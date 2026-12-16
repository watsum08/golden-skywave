export function receptionUploadOrigin() {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!configured) return window.location.origin;
  const url = configured.replace(/\/+$/, "");
  return /^https?:\/\//.test(url) ? url : "http://" + url;
}
