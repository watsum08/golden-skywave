import { photoActor, unavailable } from "@/lib/id-view";
import { networkInterfaces } from "node:os";
import { NextResponse, type NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type LanCandidate = {
  address: string;
  score: number;
};

function isPrivateIPv4(address: string): boolean {
  const parts = address.split(".").map(Number);

  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return false;
  }

  return (
    parts[0] === 10 ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168)
  );
}

function interfacePriority(name: string): number {
  // Real Wi-Fi/Ethernet network adapters are preferred to containers,
  // virtualization bridges, VPNs, and tunnel interfaces.
  if (/^(wlan|wlp|wlx|wifi|enp|eno|ens|eth|enx)/i.test(name)) {
    return 100;
  }

  if (/^(docker|br-|veth|virbr|vmnet|vbox|tun|tap|wg|tailscale|zt)/i.test(name)) {
    return -100;
  }

  return 0;
}

function findCurrentLanIp(): string | null {
  const candidates: LanCandidate[] = [];

  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (
        address.internal ||
        address.family !== "IPv4" ||
        !isPrivateIPv4(address.address)
      ) {
        continue;
      }

      const adapterScore = interfacePriority(name);

      if (adapterScore < 0) {
        continue;
      }

      candidates.push({
        address: address.address,
        score: adapterScore,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.address ?? null;
}

export async function GET(request: NextRequest) {
  // This endpoint is intended only for the local development workflow.
  // Production deployments should generate QR URLs from their public origin.
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json(
      { error: "LAN auto-detection is available only in development." },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (!await photoActor()) return unavailable();
  const address = findCurrentLanIp();

  if (!address) {
    return NextResponse.json(
      {
        error:
          "No suitable local Wi-Fi/Ethernet IPv4 address was found. Connect to a LAN and reload.",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const port = request.nextUrl.port;
  const baseUrl = `http://${address}${port ? `:${port}` : ""}`;

  return NextResponse.json(
    { baseUrl },
    { headers: { "Cache-Control": "no-store" } },
  );
}
