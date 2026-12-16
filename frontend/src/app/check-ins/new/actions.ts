"use server";

import {
  CheckInStatus,
  IdType,
  Prisma,
  RoomStatus,
  RoomType,
} from "@prisma/client";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import {
  documentFields, documentFor, documentSummary, retentionDeadline, savedFront, type Documents,
} from "@/lib/id-documents";
import { resolveGuest } from "@/lib/guests";
import { activeBeds, bedInventory, openTasks, validateBeds } from "@/lib/housekeeping";
import { arrivalsHoldingRoom, reservedGuestCount } from "@/lib/check-in-rooms";
import { logEvent } from "@/lib/staff";
import { bookingActor } from "@/lib/reservations/access";
import { BookingError, iso, today } from "@/lib/reservations/calendar";
import { availableOffers, changeBooking, checkVersion, inventoryTransaction, lockBooking, lockRooms } from "@/lib/reservations/inventory";
import { priceCharge } from "@/lib/billing";
import { prisma } from "@/lib/prisma";

export type CreateCheckInState = {
  error: string | null;
};

export async function findCheckInReservation(_state: string, formData: FormData) {
  let reservationId: string;
  try {
    await bookingActor();
    const code = getOptionalString(formData, "confirmationCode")?.toUpperCase() ?? "";
    const suffix = /^(?:GSW-)?([0-9A-F]{10})$/.exec(code)?.[1];
    if (!suffix) return "Enter the 10-character confirmation code, with or without GSW-.";
    const reservation = await prisma.reservation.findUnique({
      where: { confirmationCode: "GSW-" + suffix }, select: { id: true },
    });
    if (!reservation) return "No reservation matches that confirmation code.";
    reservationId = reservation.id;
  } catch (error) {
    return error instanceof BookingError ? error.message : "Could not look up the reservation. Try again.";
  }
  redirect("/check-ins/new?reservationId=" + encodeURIComponent(reservationId));
}

type CompleteUploadSession = {
  retainUntil: Date;
  idFrontFileKey: string;
};

type ParsedGuest = {
  firstName: string;
  lastName: string;
  phoneNumber: string | null;
  email: string | null;
  nationality: string;
  dateOfBirth: Date | null;
  primaryIdType: IdType;
  primaryIdNumber: string;
  primaryIdExpiresOn: Date;
  primaryUploadSessionToken: string | null;
  seniorCitizenIdExpiresOn: Date | null;
  isSeniorCitizen: boolean;
  pwdIdNumber: string | null;
  pwdExpiresOn: Date | null;
  seniorCitizenIdNumber: string | null;
  seniorUploadSessionToken: string | null;
};

class CheckInActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CheckInActionError";
  }
}

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

function getRequiredString(formData: FormData, fieldName: string): string {
  const value = formData.get(fieldName);

  if (typeof value !== "string" || !value.trim()) {
    throw new CheckInActionError(`${fieldName} is required.`);
  }

  return value.trim();
}

function getOptionalString(
  formData: FormData,
  fieldName: string,
): string | null {
  const value = formData.get(fieldName);

  if (typeof value !== "string") {
    return null;
  }

  return value.trim() || null;
}

function parsePositiveInteger(value: string, label: string): number {
  const parsedValue = Number(value);

  if (!Number.isInteger(parsedValue) || parsedValue < 1) {
    throw new CheckInActionError(`${label} must be at least 1.`);
  }

  return parsedValue;
}

function parseDateOnly(value: string, label: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new CheckInActionError(`${label} is invalid.`);
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new CheckInActionError(`${label} is invalid.`);
  }

  return date;
}

function parseIdType(value: string): IdType {
  const validIdTypes = Object.values(IdType) as string[];

  if (!validIdTypes.includes(value)) {
    throw new CheckInActionError("Please select a valid ID type.");
  }

  return value as IdType;
}

function validThrough(form: FormData, field: string, label: string) {
  const value = getOptionalString(form, field);
  if (!value) throw new CheckInActionError(label + " expiry date is required.");
  const expiry = parseDateOnly(value, label + " expiry date");
  if (expiry < today()) throw new CheckInActionError(label + " has expired. Enter a valid ID and upload fresh photos.");
  return expiry;
}

// Resolve masked values on the server. Never send stored numbers or storage keys to the browser.
// Perform storage I/O before locking inventory. resolveGuest rechecks the profile version under transaction.
async function prepareSavedIds(form: FormData, count: number) {
  const profiles = new Map<number, Documents>();
  if (count > Array.from(form.keys()).length) throw new CheckInActionError("Incomplete guest data.");
  for (let i = 0; i < count; i++) {
    const prefix = "guests." + i + ".";
    const primary = form.get(prefix + "reusePrimary") === "yes";
    const senior = form.get(prefix + "isSeniorCitizen") === "on" && form.get(prefix + "reuseSenior") === "yes";
    if (!primary && !senior) continue;
    const profile = await prisma.guest.findUnique({
      where: {
        id: getRequiredString(form, prefix + "profile"),
        updatedAt: new Date(getRequiredString(form, prefix + "version")),
      },
      select: documentFields,
    });
    if (!profile) throw new CheckInActionError("Guest profile changed. Review the match again.");
    for (const side of ["primary", "senior"] as const) {
      if (side === "primary" ? !primary : !senior) continue;
      const doc = documentFor(profile, side);
      const label = "Guest " + (i + 1) + " " + side + " ID";
      const info = await documentSummary(doc);
      if (info.reason) throw new CheckInActionError(label + ": " + info.reason + " Upload the front again.");
      const field = prefix + (side === "primary" ? "primaryIdNumber" : "seniorCitizenIdNumber");
      if (form.has(field) || form.has(prefix + side + "UploadSessionToken"))
        throw new CheckInActionError(label + " cannot combine a new ID with saved photos.");
      if (side === "primary") {
        if (form.get(prefix + "replaceDocument") === "yes" || form.get(prefix + "primaryIdType") !== doc.type)
          throw new CheckInActionError("A changed ID requires new photos.");
      }
    }
    profiles.set(i, profile);
  }
  return profiles;
}

function parseGuests(formData: FormData, guestCount: number, saved: Map<number, Documents>): ParsedGuest[] {
  const guests: ParsedGuest[] = [];
  const currentDay = today();

  for (let index = 0; index < guestCount; index += 1) {
    const prefix = `guests.${index}`;
    const label = index === 0 ? "Primary guest" : `Guest ${index + 1}`;
    const birthDate = getOptionalString(formData, prefix + ".dateOfBirth");
    const dateOfBirth = birthDate ? parseDateOnly(birthDate, label + " date of birth") : null;
    if (dateOfBirth && (dateOfBirth > currentDay || dateOfBirth.getUTCFullYear() < 1))
      throw new CheckInActionError(label + " date of birth must be a valid date on or before today.");

    const isSeniorCitizen =
      formData.get(`${prefix}.isSeniorCitizen`) === "on";

    const pwd = formData.get(prefix + ".pwd") === "on";
    if (pwd && (isSeniorCitizen || formData.get(prefix + ".pwdVerified") !== "on"))
      throw new BookingError(label + " must have one verified discount only.");
    const profile = saved.get(index);
    const pwdIdNumber = pwd ? getRequiredString(formData, prefix + ".pwdIdNumber").toUpperCase() : null;
    if (pwdIdNumber && (pwdIdNumber.length > 100 || guests.some(g => g.pwdIdNumber === pwdIdNumber)))
      throw new BookingError("Check each guest’s PWD ID number. It must be unique for this stay.");
    const reusePrimary = formData.get(prefix + ".reusePrimary") === "yes";
    const reuseSenior = isSeniorCitizen && formData.get(prefix + ".reuseSenior") === "yes";
    const pwdExpiresOn = pwd ? validThrough(formData, prefix + ".pwdExpiresOn", label + " PWD ID") : null;
    guests.push({
      firstName: getRequiredString(
        formData,
        `${prefix}.firstName`,
      ),
      lastName: getRequiredString(
        formData,
        `${prefix}.lastName`,
      ),
      phoneNumber:
        index === 0
          ? getRequiredString(formData, `${prefix}.phone`)
          : null,
      email:
        index === 0
          ? getOptionalString(
              formData,
              `${prefix}.email`,
            )?.toLowerCase() ?? null
          : null,
      nationality: getRequiredString(
        formData,
        `${prefix}.nationality`,
      ),
      dateOfBirth,
      primaryIdType: parseIdType(
        getRequiredString(
          formData,
          `${prefix}.primaryIdType`,
        ),
      ),
      primaryIdNumber: reusePrimary ? profile!.primaryIdNumber!.trim().toUpperCase()
        : getRequiredString(formData, prefix + ".primaryIdNumber").toUpperCase(),
      primaryIdExpiresOn: validThrough(formData, prefix + ".primaryIdExpiresOn", label + " primary ID"),
      primaryUploadSessionToken: reusePrimary
        ? null : getRequiredString(formData, prefix + ".primaryUploadSessionToken"),
      isSeniorCitizen,
      pwdIdNumber,
      pwdExpiresOn,
      seniorCitizenIdNumber: !isSeniorCitizen ? null : reuseSenior
        ? profile!.seniorCitizenIdNumber!.trim().toUpperCase()
        : getRequiredString(formData, prefix + ".seniorCitizenIdNumber").toUpperCase(),
      seniorCitizenIdExpiresOn: isSeniorCitizen
        ? validThrough(formData, prefix + ".seniorCitizenIdExpiresOn", label + " Senior Citizen ID") : null,
      seniorUploadSessionToken: isSeniorCitizen && !reuseSenior
        ? getRequiredString(formData, prefix + ".seniorUploadSessionToken") : null,
    });

    if (
      guests[index].seniorUploadSessionToken &&
      guests[index].seniorUploadSessionToken ===
      guests[index].primaryUploadSessionToken
    ) {
      throw new CheckInActionError(
        `${label} must use separate upload sessions for the primary ID and Senior Citizen ID.`,
      );
    }
  }

  const identityKeys = new Set<string>();
  const seniorIds = new Set<string>();
  const uploadTokens = new Set<string>();

  for (const [index, guest] of guests.entries()) {
    const identityKey =
      `${guest.primaryIdType}:${guest.primaryIdNumber}`;

    if (identityKeys.has(identityKey)) {
      throw new CheckInActionError(
        `Guest ${index + 1} uses an ID that was already entered for another guest.`,
      );
    }

    identityKeys.add(identityKey);
    if (guest.seniorCitizenIdNumber) {
      if (seniorIds.has(guest.seniorCitizenIdNumber))
        throw new CheckInActionError("Each senior discount requires a different verified ID.");
      seniorIds.add(guest.seniorCitizenIdNumber);
    }

    const tokens = [
      guest.primaryUploadSessionToken,
      guest.seniorUploadSessionToken,
    ];

    for (const token of tokens) {
      if (!token) continue;
      if (uploadTokens.has(token)) {
        throw new CheckInActionError(
          "Each ID document must use its own QR upload session.",
        );
      }

      uploadTokens.add(token);
    }
  }

  return guests;
}

async function getCompleteUploadSession(
  transaction: Prisma.TransactionClient,
  ownerId: string,
  token: string,
  label: string,
): Promise<CompleteUploadSession> {
  const session =
    await transaction.idUploadSession.findUnique({
      where: {
        token, ownerId,
      },
      select: {
        createdAt: true,
        idFrontFileKey: true,
        expiresAt: true,
      },
    });

  if (!session) {
    throw new CheckInActionError(
      `${label} upload session was not found.`,
    );
  }

  if (session.expiresAt <= new Date()) {
    throw new CheckInActionError(
      `${label} upload session expired. Generate a new QR code.`,
    );
  }

  if (!session.idFrontFileKey) {
    throw new CheckInActionError(
      `Upload the front photo of ${label}.`,
    );
  }

  return {
    retainUntil: retentionDeadline(session.createdAt),
    idFrontFileKey: session.idFrontFileKey,
  };
}

export async function createCheckInAction(
  _previousState: CreateCheckInState,
  formData: FormData,
): Promise<CreateCheckInState> {
  let createdCheckInId = "";

  try {
    await bookingActor();
    const roomId = getRequiredString(formData, "roomId");

    const checkInDate = parseDateOnly(
      getRequiredString(formData, "checkInDate"),
      "Check-in date",
    );

    const checkOutDate = parseDateOnly(
      getRequiredString(
        formData,
        "expectedCheckOutDate",
      ),
      "Expected check-out date",
    );

    if (checkOutDate <= checkInDate) {
      throw new CheckInActionError(
        "Expected check-out date must be after the check-in date.",
      );
    }

    const guestCount = parsePositiveInteger(
      getRequiredString(formData, "guestCount"),
      "Number of guests",
    );

    const saved = await prepareSavedIds(formData, guestCount);
    const guests = parseGuests(formData, guestCount, saved);
    const reservationId = getOptionalString(formData, "reservationId");
    const idValidThrough = guests.reduce((earliest, guest) =>
      guest.primaryIdExpiresOn < earliest ? guest.primaryIdExpiresOn : earliest, guests[0].primaryIdExpiresOn);
    if (checkOutDate > idValidThrough)
      throw new CheckInActionError("Check-out must be on or before " + iso(idValidThrough) +
        ", the earliest guest ID expiry. Shorten the stay or verify a newer ID.");
    const shorten = formData.get("shortenForIdExpiry") === "on";
    const reservationVersion = Number(formData.get("reservationVersion"));
    const replacementHash = reservationId && shorten ? createHash("sha256")
      .update(JSON.stringify(["shortened-check-in", reservationId, reservationVersion, iso(checkOutDate)]))
      .digest("hex") : null;

    const totalNights = Math.ceil(
      (checkOutDate.getTime() -
        checkInDate.getTime()) /
        MILLISECONDS_PER_DAY,
    );

    const verifiedAt = new Date();

    createdCheckInId = await inventoryTransaction(
      async (transaction) => {
        const actorUserId = await bookingActor(transaction);
        await lockRooms(transaction, [roomId]);
        const booking = reservationId ? await lockBooking(transaction, reservationId) : undefined;
        if (booking) {
          const converted = booking.status === "CANCELLED" && replacementHash
            ? await transaction.reservation.findFirst({ where: { requestHash: replacementHash, status: "CONVERTED" }, select: { id: true } })
            : booking.status === "CONVERTED" ? booking : null;
          if (converted) {
            const active = await transaction.checkIn.findFirst({
              where: { reservationId: converted.id, status: { not: "CANCELLED" } },
              select: { id: true },
            });
            if (active) return active.id;
          }
          checkVersion(booking, reservationVersion);
          const departureMatches = shorten
            ? booking.departure > idValidThrough && +checkOutDate === +idValidThrough
            : +booking.departure === +checkOutDate;
          if (booking.roomId !== roomId || +booking.arrival !== +checkInDate ||
              !departureMatches || booking.guestCount !== guests.length ||
              booking.leadFirstName !== guests[0].firstName || booking.leadLastName !== guests[0].lastName)
            throw new CheckInActionError("The stay must match the reservation. Reload or amend it first.");
        }
        if (+checkInDate !== +today())
          throw new CheckInActionError("Check in for today only. Use Reservations for future arrivals.");
        const [offer] = await availableOffers(transaction, {
          arrival: checkInDate, departure: checkOutDate, guestCount,
        }, booking, roomId);
        if (!offer)
          throw new CheckInActionError("Insufficient availability for the entire stay. Please change rooms or dates.");

        const room = await transaction.room.findUnique({
          where: {
            id: roomId,
          },
          select: {
            id: true,
            type: true,
            status: true,
            baseRatePerNight: true,
            cleaningTasks: openTasks,
            checkIns: activeBeds,
            reservations: arrivalsHoldingRoom(checkInDate),
            capacityAdults: true,
            capacityChildren: true,
          },
        });

        if (!room) {
          throw new CheckInActionError(
            "The selected room was not found.",
          );
        }

        const totalCapacity =
          room.capacityAdults +
          room.capacityChildren;

        if (guests.length > totalCapacity) {
          throw new CheckInActionError(
            `This room has a maximum capacity of ${totalCapacity} guests.`,
          );
        }

        const occupiedGuests = room.checkIns.reduce((n, s) => n + s.totalGuests, 0);
        const beds = guests.map((_, i) => Number(formData.get("guests." + i + ".bedNumber")));
        if (room.type === RoomType.DORM) {
          if (
            room.status !== RoomStatus.AVAILABLE &&
            room.status !== RoomStatus.OCCUPIED
          ) {
            throw new CheckInActionError(
              "This dorm is not currently available for check-in.",
            );
          }

          const ready = bedInventory(room).ready;
          const heldBeds = booking ? 0 : reservedGuestCount(room.reservations);
          const remainingBeds = Math.max(0, ready.length - heldBeds);
          if (guests.length > remainingBeds) {
            if (heldBeds && guests.length <= ready.length)
              throw new CheckInActionError("Some ready beds are held for confirmed arrivals. Choose another room or find the reservation.");
            throw new CheckInActionError(
              `This dorm has only ${remainingBeds} bed${
                remainingBeds === 1 ? "" : "s"
              } remaining.`,
            );
          }
          validateBeds(ready, beds);
        } else {
          if (
            room.status !== RoomStatus.AVAILABLE ||
            occupiedGuests > 0 || room.cleaningTasks.length > 0
          ) {
            throw new CheckInActionError(
              "The selected room is no longer available.",
            );
          }
        }

        const checkInGuestData:
          Prisma.CheckInGuestCreateWithoutCheckInInput[] =
          [];

        const consumedTokens: string[] = [];
        const linkedProfiles = new Set<string>();
        let seniorGuestCount = 0;

        for (const [index, guest] of guests.entries()) {
          const guestLabel =
            index === 0
              ? "the primary guest ID"
              : `guest ${index + 1}'s ID`;

          const prefix = "guests." + index;
          const choice = getOptionalString(formData, prefix + ".profile");
          if (choice && choice !== "new") {
            if (linkedProfiles.has(choice))
              throw new BookingError("One guest profile cannot be used twice in the same stay.");
            linkedProfiles.add(choice);
          }
          const existingGuest = await resolveGuest(
            transaction, guest, choice,
            getOptionalString(formData, prefix + ".version"),
            formData.get(prefix + ".replaceDocument") === "yes",
            "Guest " + (index + 1),
          );

          const stored = saved.get(index);
          if (stored && !existingGuest) throw new BookingError("A confirmed guest is required for saved IDs.");
          const primaryUpload = guest.primaryUploadSessionToken
            ? await getCompleteUploadSession(transaction, actorUserId, guest.primaryUploadSessionToken, guestLabel)
            : savedFront(stored!, "primary", guest.primaryIdNumber, guest.primaryIdExpiresOn, guestLabel);
          const seniorUpload = !guest.isSeniorCitizen ? null : guest.seniorUploadSessionToken
            ? await getCompleteUploadSession(transaction, actorUserId, guest.seniorUploadSessionToken, guestLabel + " (senior)")
            : savedFront(stored!, "senior", guest.seniorCitizenIdNumber!, guest.seniorCitizenIdExpiresOn!, guestLabel + " (senior)");

          if (guest.primaryUploadSessionToken) consumedTokens.push(guest.primaryUploadSessionToken);
          if (guest.seniorUploadSessionToken) consumedTokens.push(guest.seniorUploadSessionToken);
          if (seniorUpload) seniorGuestCount++;

          const primaryFields = {
            primaryIdType: guest.primaryIdType,
            primaryIdNumber: guest.primaryIdNumber,
            primaryIdExpiresOn: guest.primaryIdExpiresOn,
            primaryIdFrontFileKey: primaryUpload.idFrontFileKey,
            ...(guest.primaryUploadSessionToken && { primaryIdBackFileKey: null }),
            idImagesRetainUntil: primaryUpload.retainUntil,
            idImagesDeletedAt: null,
          };
          const seniorFields = seniorUpload ? {
            seniorCitizenIdNumber: guest.seniorCitizenIdNumber,
            seniorCitizenIdExpiresOn: guest.seniorCitizenIdExpiresOn,
            seniorCitizenIdFrontFileKey: seniorUpload.idFrontFileKey,
            ...(guest.seniorUploadSessionToken && { seniorCitizenIdBackFileKey: null }),
            seniorIdImagesRetainUntil: seniorUpload.retainUntil,
            seniorIdImagesDeletedAt: null,
            seniorCitizenVerifiedAt: guest.seniorUploadSessionToken ? verifiedAt : stored!.seniorCitizenVerifiedAt,
          } : {};
          const guestData = {
            firstName: guest.firstName,
            lastName: guest.lastName,
            nationality: guest.nationality,
            ...(guest.phoneNumber && { phoneNumber: guest.phoneNumber }),
            ...(guest.email && { email: guest.email }),
            ...(guest.dateOfBirth && { dateOfBirth: guest.dateOfBirth }),
            ...primaryFields,
            ...(seniorUpload && { isSeniorCitizen: true, ...seniorFields }),
          };
          const profile = existingGuest
            ? await transaction.guest.update({ where: { id: existingGuest.id }, data: guestData, select: { id: true } })
            : await transaction.guest.create({ data: guestData, select: { id: true } });

          checkInGuestData.push({
            isPrimaryGuest: index === 0,
            bedNumber: room.type === RoomType.DORM ? beds[index] : null,
            guest: { connect: { id: profile.id } },
            seniorDiscountEligible: guest.isSeniorCitizen,
            ...(guest.pwdIdNumber && {
              pwdIdNumber: guest.pwdIdNumber, pwdExpiresOn: guest.pwdExpiresOn, pwdVerifiedAt: verifiedAt,
            }),
            ...primaryFields,
            ...seniorFields,
          });
        }

        const roomRatePerNight =
          booking?.nightlyRate ?? room.baseRatePerNight;

        const dorm = room.type === RoomType.DORM;
        const walkIn = formData.get("walkInDiscount") === "on";
        const line = priceCharge({
          rate: roomRatePerNight.toFixed(2), quantity: totalNights * (dorm ? guests.length : 1),
          taxMode: "INCLUSIVE", guests: guests.length, seniors: seniorGuestCount,
          pwd: guests.filter(g => g.pwdIdNumber).length, walkIn,
        });
        if (line.amount === "0.00") throw new BookingError("Set a positive room rate before checking in.");
        if (formData.has("quotedAmount") && formData.get("quotedAmount") !== line.amount)
          throw new BookingError("The quote changed. Reload and review the current rate before continuing.");

        let stayReservationId = reservationId;
        if (booking && replacementHash) {
          const confirmationCode = "GSW-" + randomBytes(5).toString("hex").toUpperCase();
          const requestId = randomUUID();
          const { source, externalReference, roomId, arrival, guestCount, leadFirstName,
            leadLastName, leadNationality, phone, email, nightlyRate } = booking;
          const replacement = await transaction.reservation.create({
            data: {
              source, externalReference, roomId, arrival, guestCount, leadFirstName, leadLastName, leadNationality,
              phone, email, nightlyRate, departure: checkOutDate, confirmationCode, requestId,
              requestHash: replacementHash,
              status: "CONVERTED", createdById: actorUserId,
              events: { create: { actorId: actorUserId, version: 1, status: "CONVERTED",
                reason: "Shortened at check-in due to primary ID expiry. Replaces " + booking.confirmationCode } },
            },
          });
          stayReservationId = replacement.id;
          const reason = "Replaced by " + confirmationCode + " at check-in due to primary ID expiry. " +
            "Departure changed from " + iso(booking.departure) + " to " + iso(checkOutDate) + ".";
          await changeBooking(transaction, booking, actorUserId, "CANCELLED", reason);
          await logEvent(transaction, actorUserId, "RESERVATION_SHORTENED_AT_CHECK_IN", booking.id, reason);
        }

        const checkIn =
          await transaction.checkIn.create({
            data: {
              roomId,
              reservationId: stayReservationId,
              status:
                CheckInStatus.PENDING_PAYMENT,
              roomRatePerNight,

              checkInDate,
              checkOutDate,

              adults: guests.length,
              children: 0,

              totalGuests: guests.length,
              seniorGuestCount,

              seniorDiscountRate: new Prisma.Decimal("0.20"),
              seniorDiscountAmount: new Prisma.Decimal(line.seniorDiscount),
              subtotalAmount: new Prisma.Decimal(line.gross),
              finalAmount: new Prisma.Decimal(line.amount),
              folioLines: { create: {
                ...line, kind: "ROOM", description: dorm ? "Dorm bed nights" : "Room nights",
                startsOn: checkInDate, endsOn: checkOutDate, postedById: actorUserId,
              } },

              createdById: actorUserId,

              guests: {
                create: checkInGuestData,
              },
            },
            select: {
              id: true,
            },
          });

        const newOccupiedGuests =
          occupiedGuests + guests.length;

        await transaction.room.update({
          where: {
            id: roomId,
          },
          data: {
            status:
              room.type === RoomType.DORM
                ? newOccupiedGuests >=
                  totalCapacity
                  ? RoomStatus.FULL
                  : RoomStatus.OCCUPIED
                : RoomStatus.OCCUPIED,
          },
        });

        if (consumedTokens.length > 0) {
          await transaction.idUploadSession.deleteMany({ where: { token: { in: consumedTokens } } });
        }

        if (booking && !shorten) {
          await changeBooking(transaction, booking, actorUserId, "CONVERTED", "Check-in awaiting payment");
        }
        await logEvent(transaction, actorUserId, "CHECK_IN_STARTED", checkIn.id);
        await logEvent(transaction, actorUserId, "FOLIO_OPENED", checkIn.id,
          "Room charge PHP " + line.amount + " · " + (booking ? "Reservation" : "Walk-in") + (walkIn ? " · 10% direct rate" : ""));
        return checkIn.id;
      },
    );
  } catch (error: unknown) {
    if (error instanceof CheckInActionError || error instanceof BookingError) {
      return {
        error: error.message,
      };
    }

    if (
      error instanceof
        Prisma.PrismaClientKnownRequestError &&
      error.code === "P2034"
    ) {
      return {
        error:
          "Another receptionist changed this room at the same time. Please submit again.",
      };
    }

    console.error(
      "Failed to create check-in:",
      error,
    );

    return {
      error:
        "The check-in could not be created because of an unexpected server error.",
    };
  }

  revalidatePath("/");
  revalidatePath("/reservations", "layout");
  revalidatePath("/guests", "layout");
  revalidatePath("/rooms");
  revalidatePath("/housekeeping");
  revalidatePath("/check-ins");

  redirect(
    `/check-ins/${encodeURIComponent(
      createdCheckInId,
    )}/payment`,
  );
}
