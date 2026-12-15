import { createConnection, isIPv4 } from "node:net";

type Printer = { host: string; port: number };

export function thermalPrinter(env = process.env): Printer | null {
  const host = env.PMS_THERMAL_PRINTER_HOST?.trim() ?? "";
  const port = Number(env.PMS_THERMAL_PRINTER_PORT?.trim() || "9100");
  if (!isIPv4(host) || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  const [a, b] = host.split(".").map(Number);
  const local = a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
  return local ? { host, port } : null;
}

export function useThermalTextMode(env = process.env) {
  return env.PMS_THERMAL_PRINTER_FORMAT?.trim().toLowerCase() === "text";
}

export function sendThermalReceipt(printer: Printer, bytes: Buffer) {
  return new Promise<void>((resolve, reject) => {
    const socket = createConnection(printer);
    const deadline = setTimeout(() => socket.destroy(new Error("Printer connection timed out.")), 4000);
    socket.once("connect", () => socket.end(bytes, () => {
      clearTimeout(deadline);
      socket.destroySoon();
      resolve();
    }));
    socket.once("error", reject);
    socket.once("close", () => {
      clearTimeout(deadline);
      reject(new Error("Printer disconnected before the job was sent."));
    });
  });
}
