import { cashChange } from "./tender";
import { prisma } from "./prisma";

export function loadReceipt(checkInId: string, paymentId: string) {
  return prisma.$transaction(async tx => {
    const record = await tx.payment.findFirst({
      where: {
        id: paymentId,
        checkInId,
      },
      select: {
        id: true,
        amount: true,
        status: true,
        correction: { select: { originalLineIds: true, createdAt: true } },
        folioLines: { orderBy: { postedAt: "asc" } },
        method: true,
        referenceNumber: true,
        receiptNumber: true,
        receiptRoomNumber: true,
        receiptRoomName: true,
        receiptRoomType: true,
        paidAt: true,
        receiptEmailedAt: true,
        receivedById: true,

        receivedBy: {
          select: {
            firstName: true,
            lastName: true,
          },
        },

        checkIn: {
          select: {
            totalGuests: true,
            room: {
              select: {
                roomNumber: true,
                name: true,
                type: true,
              },
            },

            guests: {
              orderBy: {
                createdAt: "asc",
              },
              select: {
                isPrimaryGuest: true,
                guest: {
                  select: {
                    firstName: true,
                    lastName: true,
                    email: true,
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!record) return null;
    const folioLines = record.correction
      ? await tx.folioLine.findMany({
        where: { checkInId, id: { in: record.correction.originalLineIds } },
        orderBy: [{ postedAt: "asc" }, { id: "asc" }],
      })
      : record.folioLines;
    // The original stay payment and its check-in deposits share PostgreSQL's transaction timestamp.
    const deposits = folioLines.some(line => line.kind === "ROOM") ? await tx.keycardDeposit.aggregate({
      where: { checkInId, takenAt: record.paidAt, takenById: record.receivedById },
      _sum: { amount: true },
    }) : null;
    let cash = null;
    if (record.method === "CASH") {
      const amount = record.amount.toFixed(2);
      const prefix = "Cash · PHP " + amount + " · " + record.receiptNumber + " · Cash received PHP ";
      const audit = await tx.staffEvent.findFirst({
        where: { target: checkInId, action: "PAYMENT_RECORDED", reason: { startsWith: prefix } },
        select: { reason: true },
      });
      const [tendered, change] = audit?.reason?.slice(prefix.length).split(" · Change PHP ") ?? [];
      const recorded = tendered && cashChange(tendered, amount);
      if (recorded && recorded.change === change) cash = recorded;
    }
    const { receiptRoomNumber, receiptRoomName, receiptRoomType, receivedById, ...payment } = record;
    const room = receiptRoomNumber && receiptRoomType
      ? { roomNumber: receiptRoomNumber, name: receiptRoomName, type: receiptRoomType }
      : payment.checkIn.room;
    return { ...payment, checkIn: { ...payment.checkIn, room }, folioLines, cash,
      depositAmount: deposits?._sum.amount ?? null };
  }, { isolationLevel: "RepeatableRead" });
}
