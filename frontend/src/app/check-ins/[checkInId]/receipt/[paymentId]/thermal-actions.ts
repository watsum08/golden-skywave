"use server";

import { bookingActor } from "@/lib/reservations/access";
import { loadReceipt } from "@/lib/receipts";
import { logEvent } from "@/lib/staff";
import { prisma } from "@/lib/prisma";
import { encodeTextReceipt, encodeThermalReceipt } from "@/lib/thermal-receipt";
import { sendThermalReceipt, thermalPrinter, useThermalTextMode } from "@/lib/thermal-printer";
import { depositReference } from "@/lib/deposit-acknowledgment";

type PrintState = { message: string; sent: boolean };

export async function printThermalReceipt(
  checkInId: string, paymentId: string, _state: PrintState, _form: FormData,
): Promise<PrintState> {
  const printer = thermalPrinter();
  if (!printer) return { message: "Thermal printing is not configured.", sent: false };

  let actorId: string;
  let receipt: NonNullable<Awaited<ReturnType<typeof loadReceipt>>>;
  let jobReference: string;
  try {
    actorId = await bookingActor();
    const record = await loadReceipt(checkInId, paymentId);
    if (!record) return { message: "Receipt not found.", sent: false };
    receipt = record;
    jobReference = record.depositAmount
      ? record.receiptNumber + " · " + depositReference(record.receiptNumber)
      : record.receiptNumber;
    await logEvent(prisma, actorId, "THERMAL_PRINT_REQUESTED", paymentId, jobReference);
  } catch {
    return { message: "Could not prepare the receipt. Check your session and try again.", sent: false };
  }

  let sent = false;
  try {
    const bytes = useThermalTextMode() ? encodeTextReceipt(receipt) : await encodeThermalReceipt(receipt);
    await sendThermalReceipt(printer, bytes);
    sent = true;
  } catch {
    // A disconnected printer may have received part of the job.
  }
  try {
    await logEvent(prisma, actorId, sent ? "THERMAL_PRINT_SENT" : "THERMAL_PRINT_UNCONFIRMED",
      paymentId, jobReference);
  } catch {
    console.error("Could not record the thermal print result.");
  }
  return sent
    ? { message: receipt.depositAmount ? "Both slips sent. Check the printer for the payment receipt and deposit acknowledgment."
      : "Sent to the thermal printer. Check the printer for the receipt.", sent }
    : { message: "Could not confirm delivery. Check the printer or emulator before trying again.", sent };
}
