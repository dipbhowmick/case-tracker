import { useNavigate } from "react-router-dom";

/**
 * The single "← Back" button used at the top of every subpage (Sync history,
 * Export report, Import cases, Case details). One component, one style —
 * pages must not define their own back-button variants.
 */
export default function BackButton() {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      onClick={() => navigate("/")}
      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm font-medium text-slate-700 dark:text-slate-300 shadow-sm hover:bg-slate-100 dark:hover:bg-slate-800"
    >
      <span aria-hidden="true">←</span> Back
    </button>
  );
}