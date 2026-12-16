import dotenv from "dotenv";
import { encodeTextReceipt, encodeThermalReceipt } from "../lib/thermal-receipt";
import { sendThermalReceipt, thermalPrinter, useThermalTextMode } from "../lib/thermal-printer";
import { sampleReceiptWithDeposit } from "./sample-thermal-receipt";

dotenv.config({ path: ".env.local", quiet: true });
const printer = thermalPrinter();
if (!printer) {
  console.error("Set a LAN printer IPv4 address in PMS_THERMAL_PRINTER_HOST.");
  process.exitCode = 1;
} else {
  try {
    const bytes = useThermalTextMode() ? encodeTextReceipt(sampleReceiptWithDeposit, true)
      : await encodeThermalReceipt(sampleReceiptWithDeposit, true);
    await sendThermalReceipt(printer, bytes);
    console.log("Sample sent. Look for SAMPLE-80MM-001 and DEP-SAMPLE-80MM-001.");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    console.error("Could not confirm delivery to the emulator or printer." + (code ? " " + code : ""));
    process.exitCode = 1;
  }
}
