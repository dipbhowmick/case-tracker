/**
 * Authentication context.
 *
 * Two modes, per the product decision:
 *   - GUEST: the app is fully usable without login. Data lives only on this
 *     device (IndexedDB + localStorage under the "guest" profile) and never
 *     leaves it.
 *   - ACCOUNT: Google Sign-In via the Google Identity Services token client
 *     with the `drive.appdata` scope. The access token is used for Drive
 *     sync; the profile (email/name/picture) comes from the userinfo
 *     endpoint. Data is stored locally under the email profile AND synced
 *     two-way with the app's private Drive folder.
 *
 * Note: without backend changes the ID token cannot be server-verified — the
 * login scopes data on the device and unlocks Drive sync. That is the
 * accepted model for this app.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  GOOGLE_CLIENT_ID,
  GOOGLE_SCOPES,
  USERINFO_API,
} from "./config";

export interface AccountInfo {
  email: string;
  name: string;
  picture: string | null;
}

export interface AuthState {
  /** true while the persisted session is being restored on app start. */
  ready: boolean;
  kind: "guest" | "account" | null;
  account: AccountInfo | null;
  /** Valid Drive-scope access token when signed in (undefined while refresh pending). */
  accessToken: string | undefined;
  /** True when a silent token refresh failed and Drive sync is unavailable. */
  tokenExpired: boolean;
  /** Error from the last sign-in attempt. */
  error: string | null;
  googleAvailable: boolean;
  signInWithGoogle: () => Promise<void>;
  /** Re-authenticate with an explicit consent prompt after a failed silent refresh. */
  reconnect: () => Promise<boolean>;
  continueAsGuest: () => void;
  signOut: () => void;
  /**
   * Ensure a fresh Drive access token (silent refresh); null when unavailable.
   * `force` skips the still-valid cache check — used by the keep-alive timer
   * to rotate the token before it expires.
   */
  ensureAccessToken: (force?: boolean) => Promise<string | null>;
}

const SESSION_KEY = "casetracker:session";

/**
 * The session lives in localStorage (not sessionStorage) so the user stays
 * signed in across browser restarts until they explicitly log out. The stored
 * access token is only a cache — on app start a fresh token is requested
 * silently from Google (works while the browser's Google session is alive).
 */

interface PersistedSession extends AccountInfo {
  accessToken?: string;
  expiresAt?: number; // epoch ms
}

const AuthContext = createContext<AuthState | null>(null);

/**
 * A silent token request can hang forever if the browser's Google session
 * dies mid-request (GIS never calls back). Fail silent requests after this
 * long so they can't wedge later sign-ins behind the in-flight dedupe.
 */
const SILENT_TOKEN_TIMEOUT_MS = 20_000;

/**
 * Backstop for consent popups: if the popup dies without GIS reporting it
 * (closed externally, extension interference), sign-in must not hang on
 * "Signing in…" forever. Generous — the user may sit on the consent screen.
 */
const CONSENT_TOKEN_TIMEOUT_MS = 180_000;

/* ---------- Google Identity Services (loaded on demand) ---------- */

interface TokenClient {
  requestAccessToken: (opts?: { prompt?: "" | "consent" }) => void;
}
interface Gsi {
  accounts: {
    oauth2: {
      initTokenClient: (config: {
        client_id: string;
        scope: string;
        callback: (resp: TokenResponse) => void;
        error_callback?: (err: { type?: string; message?: string }) => void;
      }) => TokenClient;
    };
  };
}
interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
}

declare global {
  interface Window {
    google?: Gsi;
  }
}

let gsiLoading: Promise<Gsi> | null = null;

function loadGsi(): Promise<Gsi> {
  if (window.google?.accounts?.oauth2) return Promise.resolve(window.google);
  if (gsiLoading) return gsiLoading;
  gsiLoading = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = () =>
      window.google ? resolve(window.google) : reject(new Error("Google script loaded but unavailable."));
    script.onerror = () => reject(new Error("Could not load Google Sign-In (offline?)."));
    document.head.appendChild(script);
  });
  return gsiLoading;
}

async function fetchUserInfo(token: string): Promise<AccountInfo> {
  const res = await fetch(USERINFO_API, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error("Could not fetch the Google profile.");
  const json = (await res.json()) as { email?: string; name?: string; picture?: string };
  if (!json.email) throw new Error("Google profile did not include an email address.");
  return { email: json.email, name: json.name ?? json.email, picture: json.picture ?? null };
}

/* --------------------------- provider --------------------------- */

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [kind, setKind] = useState<"guest" | "account" | null>(null);
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [accessToken, setAccessToken] = useState<string | undefined>(undefined);
  const [tokenExpiresAt, setTokenExpiresAt] = useState<number | undefined>(undefined);
  const [tokenExpired, setTokenExpired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tokenClientRef = useRef<TokenClient | null>(null);
  const inflightTokenRef = useRef<Promise<{ token: string; expiresAt: number } | null> | null>(null);

  const persist = useCallback(
    (session: PersistedSession | null) => {
      try {
        if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
        else localStorage.removeItem(SESSION_KEY);
      } catch {
        // non-fatal
      }
    },
    [],
  );

  const applyAccount = useCallback(
    (info: AccountInfo, token?: string, expiresAt?: number) => {
      setKind("account");
      setAccount(info);
      setError(null);
      if (token) {
        setAccessToken(token);
        setTokenExpiresAt(expiresAt);
        setTokenExpired(false);
      }
      persist({ ...info, accessToken: token, expiresAt });
    },
    [persist],
  );

  const continueAsGuest = useCallback(() => {
    setKind("guest");
    setAccount(null);
    setAccessToken(undefined);
    setTokenExpired(false);
    persist(null);
  }, [persist]);

  const signOut = useCallback(() => {
    setKind(null);
    setAccount(null);
    setAccessToken(undefined);
    setTokenExpiresAt(undefined);
    setTokenExpired(false);
    tokenClientRef.current = null;
    // Drop any in-flight token promise: if it never settles (GIS hang), a
    // later sign-in would join the dead promise and the popup would never
    // open until a page refresh.
    inflightTokenRef.current = null;
    persist(null);
  }, [persist]);

  /** Request (or silently refresh) a Drive-scope access token. */
  const requestToken = useCallback(
    async (prompt: "" | "consent"): Promise<{ token: string; expiresAt: number } | null> => {
      const clientId = GOOGLE_CLIENT_ID;
      if (!clientId) return null;
      // Join an in-flight token request instead of firing a second one through
      // the same GIS client: the client's callback is bound to the first
      // caller's resolve, so a concurrent requestAccessToken would hang forever.
      const inflight = inflightTokenRef.current;
      if (inflight) {
        console.log("[auth] joining in-flight token request");
        return inflight;
      }
      // Create AND register the shared promise synchronously, before the GIS
      // script finishes loading. Callers that arrive back-to-back (e.g. the
      // session-restore refresh and the sync engine's ensureAccessToken on app
      // start) must join ONE request: registering only after loadGsi would let
      // both pass the dedupe guard above and fire two concurrent GIS requests,
      // one of which can fail — leaving sync stuck on "auth-required" even
      // though the Google session is alive.
      let settle!: (result: { token: string; expiresAt: number } | null) => void;
      const promise = new Promise<{ token: string; expiresAt: number } | null>((resolve) => {
        settle = resolve;
      });
      // Backstop timeout: a request must never hang the UI indefinitely —
      // silent after 20s, consent after 3min (popup closes normally report
      // via error_callback, so this only catches true hangs).
      const timeoutMs = prompt === "" ? SILENT_TOKEN_TIMEOUT_MS : CONSENT_TOKEN_TIMEOUT_MS;
      const timer = setTimeout(() => {
        console.warn("[auth] token request timed out");
        settle(null);
      }, timeoutMs);
      inflightTokenRef.current = promise;
      try {
        const gsi = await loadGsi();
        // IMPORTANT: create a NEW token client for EVERY request. A GIS client's
        // callback is permanently bound to the resolve function of the promise
        // it was created with — reusing a cached client fires the OLD request's
        // resolve and leaves the CURRENT promise hanging forever (popup opens,
        // user authorizes, popup closes, nothing happens). One client per
        // request keeps the callback ⇄ promise pairing correct.
        const client = gsi.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: GOOGLE_SCOPES,
          callback: (resp) => {
            console.log("[auth] GIS callback:", resp);
            if (resp.error || !resp.access_token) {
              settle(null);
              return;
            }
            settle({
              token: resp.access_token,
              expiresAt: Date.now() + (resp.expires_in ?? 3600) * 1000 - 60_000,
            });
          },
          error_callback: (err) => {
            console.warn("[auth] GIS error_callback:", err);
            settle(null);
          },
        });
        tokenClientRef.current = client;
        client.requestAccessToken({ prompt });
        return await promise;
      } catch (err) {
        // loadGsi (or client setup) failed — settle so joiners don't hang,
        // then report as null; callers already treat null as "no token".
        console.warn("[auth] token request failed to start:", err);
        settle(null);
        return null;
      } finally {
        clearTimeout(timer);
        if (inflightTokenRef.current === promise) inflightTokenRef.current = null;
      }
    },
    [],
  );

  const ensureAccessToken = useCallback(async (force = false): Promise<string | null> => {
    if (kind !== "account") return null;
    if (!force && accessToken && tokenExpiresAt && Date.now() < tokenExpiresAt) return accessToken;
    // Silent refresh; only ask for consent if silent fails.
    const refreshed = await requestToken("");
    if (refreshed) {
      setAccessToken(refreshed.token);
      setTokenExpiresAt(refreshed.expiresAt);
      setTokenExpired(false);
      if (account) persist({ ...account, accessToken: refreshed.token, expiresAt: refreshed.expiresAt });
      return refreshed.token;
    }
    setTokenExpired(true);
    return null;
  }, [kind, accessToken, tokenExpiresAt, requestToken, account, persist]);

  const signInWithGoogle = useCallback(async () => {
    setError(null);
    if (!GOOGLE_CLIENT_ID) {
      setError("Google sign-in is not configured (set VITE_GOOGLE_CLIENT_ID).");
      return;
    }
    try {
      console.log("[auth] requesting token (consent prompt)…");
      const result = await requestToken("consent");
      console.log("[auth] token result:", result ? "ok" : "null/cancelled");
      if (!result) {
        setError("Google sign-in was cancelled or failed. Open the browser console (F12) for details.");
        return;
      }
      const info = await fetchUserInfo(result.token);
      console.log("[auth] profile fetched:", info.email);
      applyAccount(info, result.token, result.expiresAt);
    } catch (err) {
      console.warn("[auth] sign-in error:", err);
      setError(err instanceof Error ? err.message : "Google sign-in failed.");
    }
  }, [requestToken, applyAccount]);

  /**
   * Re-authenticate after a failed silent refresh (e.g. the browser's Google
   * session ended). Shows the consent prompt; resolves true on success.
   */
  const reconnect = useCallback(async (): Promise<boolean> => {
    setError(null);
    if (!GOOGLE_CLIENT_ID) return false;
    try {
      // Revoke the cached token first. A stale consent grant (e.g. issued
      // before the drive.appdata scope was fully approved) makes Drive answer
      // 403 "insufficient permissions" forever — a silent refresh would keep
      // reproducing the same bad grant, so force Google to re-evaluate it.
      const current = accessToken;
      if (current) {
        try {
          await fetch(
            `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(current)}`,
            { method: "POST" },
          );
        } catch {
          // best effort — the consent prompt below still forces re-grant
        }
      }
      setAccessToken(undefined);
      setTokenExpiresAt(undefined);
      const result = await requestToken("consent");
      if (!result) {
        setError("Reconnect was cancelled or failed.");
        return false;
      }
      const info = await fetchUserInfo(result.token);
      applyAccount(info, result.token, result.expiresAt);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reconnect failed.");
      return false;
    }
  }, [requestToken, applyAccount, accessToken]);

  /* Restore a persisted account session on app start. */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let session: PersistedSession | null = null;
      try {
        const raw = localStorage.getItem(SESSION_KEY);
        session = raw ? (JSON.parse(raw) as PersistedSession) : null;
      } catch {
        session = null;
      }
      if (session?.email) {
        if (!cancelled) {
          setKind("account");
          setAccount({ email: session.email, name: session.name, picture: session.picture });
          // Seed a still-valid cached token into state so the app-start sync
          // can use it immediately instead of depending on the silent refresh
          // below — the source of the spurious "Re-sign-in needed" error on
          // page refresh while the Google session is actually still alive.
          if (session.accessToken && session.expiresAt && Date.now() < session.expiresAt) {
            setAccessToken(session.accessToken);
            setTokenExpiresAt(session.expiresAt);
            setTokenExpired(false);
          }
        }
        // Refresh the Drive token silently in the background so state ends up
        // with a fresh token even when the cached one is expired. Concurrent
        // callers (e.g. sync's ensureAccessToken) join this same request.
        if (GOOGLE_CLIENT_ID) {
          requestToken("").then((result) => {
            if (cancelled || !result) return;
            setAccessToken(result.token);
            setTokenExpiresAt(result.expiresAt);
            setTokenExpired(false);
            persist({ ...session!, accessToken: result.token, expiresAt: result.expiresAt });
          });
        }
      } else if (!cancelled) {
        // No persisted session — start straight in guest mode instead of
        // bouncing the user to the login page.
        setKind("guest");
      }
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [requestToken, persist]);

  /* ------------------------- session keep-alive -------------------------
     Google's GIS token client (pure client-side, implicit flow) never issues
     a refresh token, so "signed in forever" means: keep silently rotating the
     ~1-hour access token for as long as the browser's Google session lives.
     Two timers make that automatic:
       1. Proactive — refresh ~5 minutes BEFORE the current token expires, so
          a token is never found stale mid-sync.
       2. Recovery — after a failed silent refresh (tokenExpired), retry every
          5 minutes: if the user re-signs into Google in another tab (or the
          session comes back), Drive sync recovers on its own without any
          manual Reconnect click.
     The user stays signed in until they log out here, sign out of Google,
     revoke the app's access, or change their Google password.               */

  const KEEPALIVE_RETRY_MS = 5 * 60_000;

  useEffect(() => {
    if (kind !== "account" || !tokenExpiresAt) return;
    const msUntilRefresh = tokenExpiresAt - Date.now() - KEEPALIVE_RETRY_MS;
    const timer = setTimeout(() => {
      void ensureAccessToken(true);
    }, Math.max(0, msUntilRefresh));
    return () => clearTimeout(timer);
  }, [kind, tokenExpiresAt, ensureAccessToken]);

  useEffect(() => {
    if (kind !== "account" || !tokenExpired) return;
    const timer = setInterval(() => {
      void ensureAccessToken(true);
    }, KEEPALIVE_RETRY_MS);
    return () => clearInterval(timer);
  }, [kind, tokenExpired, ensureAccessToken]);

  const value = useMemo<AuthState>(
    () => ({
      ready,
      kind,
      account,
      accessToken,
      tokenExpired,
      error,
      googleAvailable: !!GOOGLE_CLIENT_ID,
      signInWithGoogle,
      reconnect,
      continueAsGuest,
      signOut,
      ensureAccessToken,
    }),
    [
      ready,
      kind,
      account,
      accessToken,
      tokenExpired,
      error,
      signInWithGoogle,
      reconnect,
      continueAsGuest,
      signOut,
      ensureAccessToken,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

/** The storage/sync profile id for the current session. */
export function profileOf(auth: Pick<AuthState, "kind" | "account">): string | null {
  if (auth.kind === "guest") return "guest";
  if (auth.kind === "account" && auth.account) return auth.account.email;
  return null;
}