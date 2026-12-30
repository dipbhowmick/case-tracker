/** Google OAuth Web client ID (Google Identity Services) used for sign-in +
 *  Drive appdata sync. This is a public identifier — safe to ship in the
 *  bundle; access is restricted by the authorized JavaScript origins set on
 *  the OAuth client (see README). Set to "" for a guest-only build. */
export const GOOGLE_CLIENT_ID =
  "46351041142-7or33ntvcsi71kagiabrcc6silqe7rqn.apps.googleusercontent.com";

/** OAuth scopes: identity + write access to the app's private Drive folder. */
export const GOOGLE_SCOPES =
  "openid email profile https://www.googleapis.com/auth/drive.appdata";

export const DRIVE_API = "https://www.googleapis.com/drive/v3";
export const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
export const USERINFO_API = "https://www.googleapis.com/oauth2/v3/userinfo";

/** Names of the sync files inside the Drive appdata folder. */
export const DRIVE_INDEX_FILE = "casetracker-index.json";
export const DRIVE_CASE_FILE_PREFIX = "casetracker-case-";

/** Tombstones older than this are pruned from Drive and locally. */
export const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

/** Re-fetch commission master data when older than this (spec: 3 months). */
export const COMMISSION_STALE_MS = 90 * 24 * 60 * 60 * 1000;

/** Max parallel Drive uploads/downloads during sync. */
export const SYNC_CONCURRENCY = 3;

/** Debounce before an automatic post-mutation sync push. */
export const SYNC_DEBOUNCE_MS = 4000;