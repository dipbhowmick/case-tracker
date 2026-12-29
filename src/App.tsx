import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router-dom";
import ConflictReviewModal from "./components/ConflictReviewModal";
import Header from "./components/Header";
import { AuthProvider, profileOf, useAuth } from "./lib/auth";
import CaseDetailsPage from "./pages/CaseDetailsPage";
import HomePage from "./pages/HomePage";
import ImportPage from "./pages/ImportPage";
import LoginPage from "./pages/LoginPage";
import SyncHistoryPage from "./pages/SyncHistoryPage";
import * as store from "./lib/store";
import { refreshOverdueCases } from "./lib/overdueRefresh";
import {
  connectStoreToSync,
  initSync,
  runSync,
  scheduleSync,
} from "./lib/sync";

// The export page pulls in jsPDF + SheetJS (~1 MB) — keep it out of the main
// bundle and load it only when the user opens /export.
const ExportPage = lazy(() => import("./pages/ExportPage"));

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Shell />
      </AuthProvider>
    </BrowserRouter>
  );
}

function Shell() {
  const auth = useAuth();
  const authRef = useRef(auth);
  authRef.current = auth;

  const [storeReady, setStoreReady] = useState(false);
  const profile = profileOf(auth);

  // Wire the sync engine to auth + connectivity once.
  useEffect(() => {
    initSync({
      ensureAccessToken: () => authRef.current.ensureAccessToken(),
      isSignedIn: () => authRef.current.kind === "account",
    });
    connectStoreToSync();
    const onOnline = () => scheduleSync();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  // (Re)load the store for the active profile and run the app-load sync.
  useEffect(() => {
    if (!profile) {
      setStoreReady(false);
      return;
    }
    let cancelled = false;
    setStoreReady(false);
    void store.initStore(profile).then(async () => {
      if (cancelled) return;
      setStoreReady(true);
      if (authRef.current.kind === "account") {
        // Cases imported before signing in live under the "guest" profile,
        // which never syncs on its own — copy them into the account profile
        // so the push below uploads them to Drive (and other devices).
        const copied = await store.migrateGuestRecordsToAccount();
        if (cancelled) return;
        if (copied > 0) {
          console.log(`[sync] migrated ${copied} guest case(s) into the account profile`);
        }
        void runSync("app-load"); // drive ⇄ local on app load
      }
      // App-load fetch: re-pull the status of every overdue case from the
      // backend so the dashboard reflects reality (disposed cases move to
      // Closed, new hearing dates move cases to Upcoming). Runs in the
      // background — the store updates as each fetch lands.
      void refreshOverdueCases();
    });
    return () => {
      cancelled = true;
    };
  }, [profile]);

  if (!auth.ready || (profile !== null && !storeReady)) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-center">
          <div className="text-3xl" aria-hidden="true">
            ⚖️
          </div>
          <p className="mt-2 flex items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-indigo-400 dark:border-indigo-500/60 border-t-transparent" />
            CaseTracker
          </p>
        </div>
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          auth.kind === null ? <Navigate to="/login" replace /> : <Layout />
        }
      >
        <Route path="/" element={<HomePage />} />
        <Route path="/case" element={<CaseDetailsPage />} />
        <Route path="/import" element={<ImportPage />} />
        <Route path="/sync-history" element={<SyncHistoryPage />} />
        <Route
          path="/export"
          element={
            <Suspense
              fallback={
                <div className="flex justify-center py-16">
                  <span className="h-6 w-6 animate-spin rounded-full border-2 border-indigo-400 dark:border-indigo-500/60 border-t-transparent" />
                </div>
              }
            >
              <ExportPage />
            </Suspense>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

function Layout() {
  const auth = useAuth();
  return (
    <div className="min-h-screen">
      <Header />
      <main className="mx-auto max-w-5xl px-3 py-4 sm:px-4 sm:py-6">
        <Outlet />
      </main>
      {/* Blocking deletion-conflict review (signed-in users only). */}
      {auth.kind === "account" && <ConflictReviewModal />}
    </div>
  );
}