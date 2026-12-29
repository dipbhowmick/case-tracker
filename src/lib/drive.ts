/**
 * Minimal Google Drive REST client for the app's private appdata folder.
 *
 * With the `drive.appdata` scope, every created file must explicitly set
 * `parents: ["appDataFolder"]` — the files then live in (and can only be read
 * from) the hidden applicationDataFolder of the signed-in Google account,
 * invisible to the user's Drive UI and to other apps.
 */
import { DRIVE_API, DRIVE_UPLOAD_API } from "./config";
import { recordApiCall } from "./syncLog";

/** Short, token-free label for the audit log (path only — no host/query). */
function endpointLabel(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/**
 * fetch wrapper that records every Drive API call in the local audit log.
 * `activityId` links the call to the sync activity that made it (see syncLog).
 */
async function driveFetch(
  url: string,
  init: RequestInit,
  method: string,
  activityId?: string,
): Promise<Response> {
  const t0 = Date.now();
  try {
    const res = await fetch(url, init);
    recordApiCall({
      method,
      endpoint: endpointLabel(url),
      status: res.status,
      durationMs: Date.now() - t0,
      activityId,
    });
    return res;
  } catch (err) {
    recordApiCall({
      method,
      endpoint: endpointLabel(url),
      status: 0,
      durationMs: Date.now() - t0,
      error: err instanceof Error ? err.message : String(err),
      activityId,
    });
    throw err;
  }
}

export class DriveError extends Error {
  httpStatus?: number;
  /** 401/403 → the access token is no longer usable. */
  authRequired: boolean;
  constructor(message: string, httpStatus?: number) {
    super(message);
    this.name = "DriveError";
    this.httpStatus = httpStatus;
    this.authRequired = httpStatus === 401 || httpStatus === 403;
  }
}

function authHeaders(token: string): HeadersInit {
  return { Authorization: `Bearer ${token}` };
}

/**
 * @param what short label of the failing call, e.g. "GET /files/abc123" —
 *             included in the error so the sync chip / history page show
 *             WHICH Drive operation failed.
 */
async function handle<T>(res: Response, what: string): Promise<T> {
  if (res.ok) return (await res.json()) as T;
  let detail = "";
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    detail = body?.error?.message ?? "";
  } catch {
    // ignore
  }
  throw new DriveError(
    detail
      ? `Drive API error (${what}, HTTP ${res.status}): ${detail}`
      : `Drive API error (${what}, HTTP ${res.status}).`,
    res.status,
  );
}

export interface DriveFileRef {
  id: string;
  name: string;
}

/** List all files in the appdata folder (name → id map). Handles pagination. */
export async function listAppDataFiles(
  token: string,
  activityId?: string,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      spaces: "appDataFolder",
      fields: "nextPageToken, files(id, name)",
      pageSize: "1000",
    });
    if (pageToken) params.set("pageToken", pageToken);
    const res = await driveFetch(
      `${DRIVE_API}/files?${params}`,
      { headers: authHeaders(token) },
      "GET",
      activityId,
    );
    const json = await handle<{ files?: DriveFileRef[]; nextPageToken?: string }>(res, "GET /files");
    for (const f of json.files ?? []) map.set(f.name, f.id);
    pageToken = json.nextPageToken;
  } while (pageToken);
  return map;
}

/** GET a file's JSON content. Returns null when the file does not exist (404). */
export async function getFileJson<T>(
  token: string,
  fileId: string,
  activityId?: string,
): Promise<T | null> {
  const res = await driveFetch(
    `${DRIVE_API}/files/${fileId}?alt=media`,
    { headers: authHeaders(token) },
    "GET",
    activityId,
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    await handle(res, `GET /files/${fileId}`); // throws DriveError
    return null;
  }
  return (await res.json()) as T;
}

function multipartBody(name: string, json: string): { contentType: string; body: string } {
  const boundary = `--------casetracker${Date.now().toString(16)}`;
  // `parents: ["appDataFolder"]` is REQUIRED: with the drive.appdata scope the
  // API rejects uploads that don't explicitly target the hidden appdata folder
  // ("Missing parents: ['appDataFolder'] on Upload").
  const metadata = JSON.stringify({ name, parents: ["appDataFolder"] });
  const body =
    `--${boundary}\r\n` +
    "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    "Content-Type: application/json\r\n\r\n" +
    `${json}\r\n` +
    `--${boundary}--`;
  return { contentType: `multipart/related; boundary=${boundary}`, body };
}

/** Create a JSON file in the appdata folder. Returns the new file id. */
export async function createFile(
  token: string,
  name: string,
  json: string,
  activityId?: string,
): Promise<string> {
  const { contentType, body } = multipartBody(name, json);
  const res = await driveFetch(
    `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id`,
    {
      method: "POST",
      headers: { ...authHeaders(token), "Content-Type": contentType },
      body,
    },
    "POST",
    activityId,
  );
  return handle<{ id: string }>(res, `POST /files (${name})`).then((r) => r.id);
}

/**
 * Overwrite a file's JSON content, keeping its name and metadata untouched.
 * NOTE: must NOT use multipart here — metadata sent on an update is applied,
 * which would rename the file (breaking every name-based lookup).
 */
export async function updateFile(
  token: string,
  fileId: string,
  json: string,
  activityId?: string,
): Promise<void> {
  const res = await driveFetch(
    `${DRIVE_UPLOAD_API}/files/${fileId}?uploadType=media`,
    {
      method: "PATCH",
      headers: { ...authHeaders(token), "Content-Type": "application/json" },
      body: json,
    },
    "PATCH",
    activityId,
  );
  await handle(res, `PATCH /files/${fileId}`);
}

/** Create-or-update in one call: uses the known id when present. */
export async function putFile(
  token: string,
  name: string,
  json: string,
  existingId?: string,
  activityId?: string,
): Promise<string> {
  if (existingId) {
    await updateFile(token, existingId, json, activityId);
    return existingId;
  }
  return createFile(token, name, json, activityId);
}

export async function deleteFile(token: string, fileId: string, activityId?: string): Promise<void> {
  const res = await driveFetch(
    `${DRIVE_API}/files/${fileId}`,
    { method: "DELETE", headers: authHeaders(token) },
    "DELETE",
    activityId,
  );
  if (!res.ok && res.status !== 404) await handle(res, `DELETE /files/${fileId}`);
}