import { escapeEmailHtml as escapeHtml } from "./hotel-contact";

// Keep the phone page independent of the Next.js browser runtime, including Fast Refresh.
const uploadGuard = `
  const form = document.querySelector("form");
  const button = form.querySelector("button");
  const status = form.querySelector("[role=status]");
  let sending = false;
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (sending) return;
    sending = true;
    button.disabled = true;
    button.textContent = "Sending…";
    status.textContent = "Sending photo to reception.";
    requestAnimationFrame(() => requestAnimationFrame(() => {
      HTMLFormElement.prototype.submit.call(form);
    }));
  });
  window.addEventListener("pageshow", event => {
    if (!event.persisted) return;
    sending = false;
    button.disabled = false;
    button.textContent = "Send to reception";
    status.textContent = "";
  });
`;

export function phonePhotoUploadPage({ session, title, description, photoLabel, success, action, error }: {
  session: { expiresAt: Date; received: boolean } | null;
  title: string;
  description: string;
  photoLabel: string;
  success: string;
  action: string;
  error?: string;
}) {

  let content: string;
  if (!session) {
    content = '<p class="notice" role="alert">This QR link is no longer available. Ask reception for a new code.</p>';
  } else if (+session.expiresAt <= Date.now()) {
    content = '<p class="notice" role="alert">This QR link has expired. Ask reception for a new QR code.</p>';
  } else if (session.received) {
    content = '<p class="notice success" role="status">' + escapeHtml(success) + '</p>';
  } else {
    content = `
      ${error ? `<p class="notice" role="alert">${escapeHtml(error)}</p>` : ""}
      <form action="${escapeHtml(action)}" method="post" enctype="multipart/form-data">
        <label for="frontId">${escapeHtml(photoLabel)} *</label>
        <input id="frontId" name="front" type="file" accept="image/*" capture="environment" required>
        <button type="submit">Send to reception</button>
        <p class="sr-only" role="status"></p>
        <p class="hint">Keep this page open until the upload confirmation appears.</p>
      </form>
      <script>${uploadGuard}</script>`;
  }

  return new Response(`<!doctype html>
  <html lang="en">
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} · Golden Sky Wave</title>
  <style>
    :root { color-scheme: dark; font: 16px/1.5 system-ui, sans-serif; background: #191f26; color: #f1eee7; }
    body { margin: 0; }
    main { box-sizing: border-box; max-width: 28rem; margin: 0 auto; padding: 1.25rem; }
    h1 { margin: 0; font-size: 1.5rem; }
    .hint { margin: .35rem 0 0; color: #bac6d2; font-size: .875rem; }
    form, .notice { margin-top: 1.25rem; padding: 1rem; border: 1px solid #506071; border-radius: .75rem; background: #222b35; }
    .notice { color: #f4d39a; }
    .success { color: #a6edcb; }
    label { display: block; font-weight: 600; }
    input, button { box-sizing: border-box; width: 100%; min-height: 3rem; margin: .6rem 0; font: inherit; }
    input { border: 1px solid #617283; border-radius: .4rem; padding: .45rem; background: #191f26; }
    input::file-selector-button { margin-right: .45rem; font: inherit; }
    button { border: 0; border-radius: .4rem; background: #d8b87e; color: #191f26; font-weight: 650; }
    button:disabled { opacity: .75; }
    :focus-visible { outline: 2px solid #e5c48c; outline-offset: 3px; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  </style>
  <main>
    <h1>${escapeHtml(title)}</h1>
    <p class="hint">${escapeHtml(description)}</p>
    ${content}
  </main>
  </html>`, {
    status: session ? 200 : 404,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
