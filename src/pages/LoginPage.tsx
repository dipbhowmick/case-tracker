import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";

/** Clean Google login page — with an explicit "continue as guest" escape hatch. */
export default function LoginPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  // Once an account session exists (restored or just signed in), go to the
  // dashboard. Guests stay here so they can actually sign in.
  useEffect(() => {
    if (auth.kind === "account") navigate("/", { replace: true });
  }, [auth.kind, navigate]);

  const onGoogle = async () => {
    setBusy(true);
    await auth.signInWithGoogle();
    setBusy(false);
  };

  const onGuest = () => {
    auth.continueAsGuest();
    navigate("/", { replace: true });
  };

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center shadow-sm sm:p-8">
        <div className="text-4xl" aria-hidden="true">
          ⚖️
        </div>
        <h1 className="mt-2 text-2xl font-bold text-indigo-700 dark:text-indigo-300">CaseTracker</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Track consumer commission cases from e-jagriti.gov.in — hearings, history and
          statuses in one place.
        </p>

        <button
          type="button"
          onClick={onGoogle}
          disabled={busy || !auth.googleAvailable}
          className="mt-6 flex w-full items-center justify-center gap-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-300 shadow-sm hover:bg-slate-50 dark:hover:bg-slate-800/60 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <GoogleLogo />
          {busy ? "Signing in…" : "Continue with Google"}
        </button>

        {!auth.googleAvailable && (
          <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
            Google sign-in is not configured on this deployment (set
            <code className="mx-1 rounded bg-amber-50 dark:bg-amber-500/10 px-1">GOOGLE_CLIENT_ID</code> in
            <code className="mx-1 rounded bg-amber-50 dark:bg-amber-500/10 px-1">src/lib/config.ts</code>).
            Guest mode works without it.
          </p>
        )}

        <div className="my-4 flex items-center gap-3 text-xs text-slate-400 dark:text-slate-500">
          <span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
          or
          <span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
        </div>

        <button
          type="button"
          onClick={onGuest}
          className="w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-indigo-700"
        >
          Continue as guest
        </button>
        <p className="mt-2 text-xs text-slate-400 dark:text-slate-500">
          Guest data is stored on this device only. Sign in to sync across devices via
          your private Google Drive folder.
        </p>

        {auth.error && <p className="mt-3 text-sm text-red-600 dark:text-red-400">{auth.error}</p>}
      </div>
    </div>
  );
}

function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}