import { Prisma } from "@prisma/client";
import type { ThermalReceipt } from "../lib/thermal-receipt";

const amount = (value: string) => new Prisma.Decimal(value);
const zero = amount("0.00");

export const sampleThermalReceipt: ThermalReceipt = {
  id: "sample-print",
  status: "PAID",
  method: "CASH",
  receiptNumber: "SAMPLE-80MM-001",
  referenceNumber: null,
  paidAt: new Date("2026-12-13T03:00:00Z"),
  receivedBy: { firstName: "Sample", lastName: "Cashier" },
  checkIn: {
    room: { roomNumber: "301", name: "Double room", type: "STANDARD" },
    totalGuests: 1,
    guests: [{ isPrimaryGuest: true, guest: { firstName: "Sample", lastName: "Guest", email: null } }],
  },
  correction: null,
  receiptEmailedAt: null,
  cash: { tendered: "1200.00", change: "80.00" },
  amount: amount("1120.00"),
  folioLines: [{
    id: "sample-room",
    checkInId: "sample-stay",
    paymentId: "sample-print",
    postedById: "sample-cashier",
    postedAt: new Date("2026-12-13T02:30:00Z"),
    kind: "ROOM",
    catalogCode: null,
    beneficiaryId: null,
    description: "Room nights",
    startsOn: new Date("2026-12-13"),
    endsOn: new Date("2026-12-14"),
    quantity: 1,
    unitPrice: amount("1120.00"),
    gross: amount("1120.00"),
    taxMode: "INCLUSIVE",
    seniorDiscount: zero,
    pwdDiscount: zero,
    walkInDiscount: zero,
    vatRemoved: zero,
    vat: amount("120.00"),
    exempt: zero,
    amount: amount("1120.00"),
  }],
};
