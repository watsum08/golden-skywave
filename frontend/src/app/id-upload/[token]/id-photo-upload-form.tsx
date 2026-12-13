import type { ReactNode } from "react";

const uploadGuard = `
(() => {
  const form = document.getElementById("guest-id-photo-upload");
  const installed = Symbol.for("gsw.idUploadGuard");
  if (!(form instanceof HTMLFormElement) || form[installed]) return;

  const button = form.querySelector('button[type="submit"]');
  const label = form.querySelector("[data-upload-label]");
  const spinner = form.querySelector("[data-upload-spinner]");
  const status = form.querySelector('[role="status"]');
  if (!button || !label || !spinner || !status) return;

  // JS-only state keeps the server-rendered form unchanged during hydration.
  form[installed] = true;
  let sending = false;

  function setSending(value) {
    sending = value;
    button.disabled = value;
    label.hidden = value;
    spinner.hidden = !value;
    if (value) button.setAttribute("aria-label", "Sending ID photos to reception");
    else button.removeAttribute("aria-label");
    status.textContent = value ? "Sending ID photos to reception." : "";
  }

  form.addEventListener("submit", (event) => {
    // This event only fires once the browser has validated the required photos.
    event.preventDefault();
    if (sending) return;
    setSending(true);

    // Paint the locked button and spinner, then send one native multipart POST.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (sending && form.isConnected) HTMLFormElement.prototype.submit.call(form);
      });
    });
  });

  window.addEventListener("pageshow", (event) => {
    if (event.persisted) setSending(false);
  });

})();
`;

export function IdPhotoUploadForm({ token, children }: { token: string; children: ReactNode }) {
  return (
    <>
      <form
        id="guest-id-photo-upload"
        action={"/api/id-upload-sessions/" + encodeURIComponent(token)}
        method="POST"
        encType="multipart/form-data"
        className="space-y-6"
      >
        {children}

        <button
          type="submit"
          className="flex min-h-14 w-full items-center justify-center rounded-lg bg-primary px-4 py-3 text-base font-semibold text-primary-foreground disabled:opacity-75"
        >
          <span data-upload-label="">Send to reception</span>
          <span hidden aria-hidden="true" data-upload-spinner="">
            <svg
              viewBox="0 0 24 24"
              width="20"
              height="20"
              fill="none"
              className="motion-safe:animate-spin"
            >
              <circle
                cx="12"
                cy="12"
                r="9"
                stroke="currentColor"
                strokeWidth="3"
                opacity="0.4"
              />
              <path
                d="M12 3a9 9 0 0 1 9 9"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </svg>
          </span>
        </button>

        <p role="status" className="sr-only" />
        <p className="text-xs text-muted-foreground">
          Keep this page open until the upload confirmation appears.
        </p>
      </form>
      {/* Constant script in the QR page HTML: works even if Next's client bundle never loads. */}
      <script dangerouslySetInnerHTML={{ __html: uploadGuard }} />
    </>
  );
}
