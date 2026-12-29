import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { toggleTheme, useTheme } from "../lib/theme";

/**
 * Small square-ish header button: icon-only on phones, icon + label from
 * `labelAt` (a Tailwind breakpoint prefix) upward. Keeps the navbar to a
 * single row on every screen size.
 */
function navBtn(labelAt: "sm" | "md" | "lg"): string {
  return `flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 text-sm font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 ${labelAt}:px-2.5`;
}

/** App header: brand, page links, account — compact on mobile. */
export default function Header() {
  const auth = useAuth();
  const navigate = useNavigate();
  const theme = useTheme();

  const onLogout = () => {
    auth.signOut();
    navigate("/login", { replace: true });
  };

  return (
    <header className="sticky top-0 z-20 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 shadow-sm backdrop-blur">
      <div className="mx-auto flex h-14 max-w-5xl items-center gap-2 px-3 sm:px-4">
        {/* Brand — full label always visible, including on phones */}
        <Link
          to="/"
          title="CaseTracker home"
          className="flex shrink-0 items-center gap-1.5 text-lg font-bold text-indigo-700 dark:text-indigo-300"
        >
          <span aria-hidden="true">⚖️</span>
          <span>CaseTracker</span>
        </Link>

        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          {/* Page links — icons on phones, labels appear on wider screens */}
          <Link
            to="/sync-history"
            title="Sync & API call history (stored on this device only)"
            aria-label="Sync history"
            className={navBtn("lg")}
          >
            <span aria-hidden="true">🔄</span>
            <span className="hidden lg:inline">Sync</span>
          </Link>

          <Link
            to="/export"
            title="Export report"
            aria-label="Export report"
            className={navBtn("md")}
          >
            <span aria-hidden="true">📊</span>
            <span className="hidden md:inline">Export</span>
          </Link>

          <Link
            to="/import"
            title="Add / import cases"
            aria-label="Import cases"
            className="flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
          >
            <span aria-hidden="true">📥</span>
            <span className="hidden sm:inline">Import</span>
          </Link>

          {/* Theme toggle — always visible (icon-only at every size) */}
          <button
            type="button"
            onClick={toggleTheme}
            title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            className={navBtn("sm")}
          >
            <span aria-hidden="true">{theme === "dark" ? "☀️" : "🌙"}</span>
          </button>

          {/* Account — divider, avatar, sign-out / sign-in */}
          {auth.kind === "account" && (
            <>
              <span className="mx-0.5 hidden h-6 w-px bg-slate-200 dark:bg-slate-700 sm:block" aria-hidden="true" />
              {auth.account?.picture && (
                <img
                  src={auth.account.picture}
                  alt=""
                  title={auth.account.email}
                  referrerPolicy="no-referrer"
                  className="hidden h-8 w-8 shrink-0 rounded-full border border-slate-200 dark:border-slate-800 sm:block"
                />
              )}
              <button
                type="button"
                onClick={onLogout}
                title="Sign out"
                className="flex h-9 shrink-0 items-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Logout
              </button>
            </>
          )}
          {auth.kind === "guest" && (
            <Link
              to="/login"
              className="flex h-9 shrink-0 items-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Login
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}