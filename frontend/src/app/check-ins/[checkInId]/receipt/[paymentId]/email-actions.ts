"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { bookingActor } from "@/lib/reservations/access";
import { loadReceipt } from "@/lib/receipts";
import { receiptEmailConfig, deliverReceiptEmail } from "@/lib/receipt-email-delivery";
import { buildReceiptEmail } from "@/lib/receipt-email";
import { receiptRows, renderReceiptImage } from "@/lib/thermal-receipt";
import { logEvent } from "@/lib/staff";

export type ReceiptEmailState = { message: string; sent: boolean };

export async function sendReceiptEmail(checkInId: string, paymentId: string, lastSent: string,
  _state: ReceiptEmailState, form: FormData): Promise<ReceiptEmailState> {
  const error = (message: string) => ({ message, sent: false });
  const recipient = z.string().trim().max(254).pipe(z.email()).safeParse(form.get("recipient"));
  if (!recipient.success)
    return error("Enter one valid recipient email address.");
  if (form.get("confirmRecipient") !== "on")
    return error("Confirm the recipient address before sending.");
  const config = receiptEmailConfig();
  if (!config) return error("The receipt email sender is not configured.");

  const id = "receipt-email-" + createHash("sha256")
    .update(JSON.stringify([paymentId, lastSent, recipient.data.toLowerCase()])).digest("hex");
  let sentToProvider = false;
  try {
    const actorId = await bookingActor();
    const receipt = await loadReceipt(checkInId, paymentId);
    if (!receipt || receipt.status !== "PAID")
      return error("Only current paid receipts can be emailed from this screen.");

    const rendered = await renderReceiptImage(receiptRows(receipt));
    const filename = receipt.receiptNumber.replace(/[^A-Za-z0-9_-]/g, "_") + ".png";
    const message = {
      ...buildReceiptEmail(receipt),
      attachment: { filename, content: rendered.toString("base64") },
    };

    const result = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${paymentId} AND "checkInId" = ${checkInId} FOR UPDATE`;
      if (await bookingActor(tx) !== actorId) return "session";
      const payment = await tx.payment.findUnique({
        where: { id: paymentId, checkInId }, select: { status: true, receiptEmailedAt: true },
      });
      if (!payment || payment.status !== "PAID") return "inactive";
      if (await tx.staffEvent.findUnique({ where: { id }, select: { id: true } })) return "accepted";
      if ((payment.receiptEmailedAt?.toISOString() ?? "") !== lastSent) return "stale";

      const result = await deliverReceiptEmail(config, recipient.data, id, message);
      if (result !== "accepted") {
        await logEvent(tx, actorId, result === "unknown" ? "RECEIPT_EMAIL_UNCONFIRMED" : "RECEIPT_EMAIL_FAILED",
          paymentId, receipt.receiptNumber);
        return result;
      }
      sentToProvider = true;
      await tx.payment.update({ where: { id: paymentId }, data: { receiptEmailedAt: new Date() } });
      await tx.staffEvent.create({ data: { id, actorId, action: "RECEIPT_EMAIL_SENT", target: paymentId,
        reason: receipt.receiptNumber } });
      return "accepted";
    }, { timeout: 15000 });

    if (result === "inactive") return error("This receipt is no longer eligible for email.");
    if (result === "session") return error("Sign in again before sending.");
    if (result === "stale") return error("Someone already emailed this receipt. Reload and review before sending again.");
    if (result === "configuration") return error("The email provider rejected the sender settings. Ask an admin to check them.");
    if (result === "rejected") return error("The email provider did not accept this email. Check the recipient and try again.");
    if (result === "unknown")
      return error("The send could not be confirmed. Retry from this form with the same address to avoid a duplicate.");

    revalidatePath("/check-ins/" + checkInId);
    revalidatePath("/check-ins/" + checkInId + "/receipt/" + paymentId);
    return { sent: true, message: "Receipt accepted by the email provider." };
  } catch {
    return error(sentToProvider
      ? "The provider accepted the email, but the PMS could not save the result. Retry from this form with the same address."
      : "Could not confirm the email. Check your session and retry from this form with the same address.");
  }
}
