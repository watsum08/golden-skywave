import { readFile } from "node:fs/promises";
import path from "node:path";
import { receiptContactEmail, receiptLogoCid } from "./receipt-email";

export function readReceiptLogo() {
  return readFile(path.join(process.cwd(), "public", "img", "goldenskywave-email-logo.png"));
}

type Message = {
  subject: string;
  html: string;
  text: string;
  attachment: { filename: string; content: string };
};

export function receiptEmailConfig(env = process.env) {
  const key = env.RESEND_API_KEY?.trim();
  const from = env.PMS_RECEIPT_FROM?.trim();
  return key && from ? { key, from } : null;
}

export async function deliverReceiptEmail(
  config: NonNullable<ReturnType<typeof receiptEmailConfig>>,
  to: string,
  idempotencyKey: string,
  message: Message,
  request = fetch,
) {
  try {
    const logo = await readReceiptLogo();
    const response = await request("https://api.resend.com/emails", {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
      headers: {
        Authorization: "Bearer " + config.key,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        from: config.from, to: [to], subject: message.subject,
        reply_to: receiptContactEmail,
        html: message.html, text: message.text,
        attachments: [
          message.attachment,
          { filename: "golden-sky-wave.png", content: logo.toString("base64"), content_id: receiptLogoCid },
        ],
      }),
    });
    if (!response.ok) {
      if ([401, 403].includes(response.status)) return "configuration" as const;
      if (response.status === 409 || response.status >= 500) return "unknown" as const;
      return "rejected" as const;
    }
    const data: unknown = await response.json();
    if (typeof data === "object" && data && "id" in data && typeof data.id === "string" && data.id)
      return "accepted" as const;
  } catch {
    // A timeout or interrupted response can still have reached the provider.
  }
  return "unknown" as const;
}
