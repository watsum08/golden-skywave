type UploadStatus =
  | { state: "ok"; front: string; back: string }
  | { state: "expired" | "missing" | "access" | "retry" };

// A dev server or proxy can also return an HTML 404. Only the upload API
// can tell us that this particular QR session is no longer usable.
export async function readUploadStatus(response: Response): Promise<UploadStatus> {
  if (response.status === 401 || response.status === 403) return { state: "access" };
  if (!response.headers.get("content-type")?.includes("application/json")) return { state: "retry" };
  const result = await response.json().catch(() => null);
  if (response.status === 404 && result?.code === "UPLOAD_MISSING") return { state: "missing" };
  if (response.status === 410 && result?.code === "UPLOAD_EXPIRED") return { state: "expired" };
  if (response.ok && typeof result?.front === "string" && typeof result.back === "string") {
    return { state: "ok", front: result.front, back: result.back };
  }
  return { state: "retry" };
}
