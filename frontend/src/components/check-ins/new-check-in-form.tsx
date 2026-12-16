"use client";

import {
  useActionState,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  InputHTMLAttributes,
} from "react";
import type { SavedId, Side } from "@/lib/id-documents";
import type { ReservationSource } from "@prisma/client";
import { dateOnly, iso, nights, pesos, today as propertyToday } from "@/lib/reservations/calendar";
import { isOtaSource } from "@/lib/reservations/sources";
import { securityDepositAmount } from "@/lib/keycard-deposit";
import { priceCharge } from "@/lib/billing";
import { BillBreakdown } from "./bill-breakdown";
import { identityKey } from "@/lib/guests";
import {
  createEmptyGuest, createEmptyUpload, updateGuestDetails, updateUpload,
  type GuestFormState, type UploadState,
} from "./guest-state";
import { IdViewer, UploadPreview } from "./id-viewer";
import { RoomPicker } from "./room-picker";
import { StayDates } from "./stay-dates";
import { NationalityPicker } from "@/components/ui/nationality-picker";
import { DateField } from "@/components/ui/date-field";
import { readUploadStatus } from "@/lib/upload-status";
import { receptionUploadOrigin } from "@/lib/reception-upload-origin";
import { BedPicker } from "./bed-picker";
import { GuestMatch, type GuestChoice } from "./guest-match";
import { searchRooms } from "@/app/reservations/actions";
import Link from "@/components/layout/link";
import { SubmitButton } from "@/components/ui/submit-button";
import { QRCodeSVG } from "qrcode.react";

import {
  createCheckInAction,
  type CreateCheckInState,
} from "@/app/check-ins/new/actions";
import type { CheckInRoom } from "@/lib/check-in-rooms";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type NewCheckInFormProps = {
  rooms: CheckInRoom[];
  initialRoomId?: string;
  today: string;
  canMatchGuests: boolean;
  suggestedGuest?: { id: string; firstName: string; lastName: string; primaryIdType: string | null } | null;
  booking?: {
    id: string; version: number; departure: string; guestCount: number;
    source: ReservationSource | null;
    firstName: string; lastName: string; phone: string; email: string;
    nationality: string;
  };
};

type IdUploadQrSectionProps = {
  documentKind: Side;
  title: string;
  now: number;
  description: string;
  upload: UploadState;
  submitting: boolean;
  onPatch: (patch: Partial<UploadState>) => void;
};

const initialActionState: CreateCheckInState = {
  error: null,
};

function uploadProblem(upload: UploadState, now: number) {
  if (upload.problem) return upload.problem;
  return upload.token && now >= upload.deadline ? "expired" : null;
}

function storedId(guest: GuestFormState, side: Side, now: number, day: string) {
  const saved = guest.choice?.[side];
  if (!saved || saved.reason || !saved.expiresOn || saved.expiresOn < day || saved.deadline <= now) return null;
  const enteredExpiry = side === "primary" ? guest.primaryIdExpiresOn : guest.seniorCitizenIdExpiresOn;
  if (enteredExpiry && enteredExpiry !== saved.expiresOn) return null;
  const upload = guest[`${side}Upload`];
  if (upload.isCreating || upload.token) return null;
  const replacing = side === "primary" ? guest.freshPrimary : guest.freshSenior || guest.seniorCitizenIdNumber;
  if (replacing) return null;
  return saved;
}

function requiredDocuments(guests: GuestFormState[], now: number, day: string) {
  return guests.flatMap((guest, index) => {
    const label = "Guest " + (index + 1);
    const documents = [];
    if (!storedId(guest, "primary", now, day))
      documents.push({ label: label + " primary ID", upload: guest.primaryUpload });
    if (guest.isSeniorCitizen && !storedId(guest, "senior", now, day))
      documents.push({ label: label + " Senior Citizen ID", upload: guest.seniorUpload });
    return documents;
  });
}

function isUploadReady(upload: UploadState, now: number) {
  return Boolean(
    upload.token &&
      !upload.isCreating &&
      !upload.needsReview &&
      !uploadProblem(upload, now) &&
      upload.frontVersion,
  );
}

export function NewCheckInForm({
  rooms,
  initialRoomId,
  today,
  canMatchGuests,
  suggestedGuest,
  booking,
}: NewCheckInFormProps) {
  const initialSelectedRoomId =
    initialRoomId &&
    rooms.some(
      (room) => room.id === initialRoomId && room.status === "AVAILABLE",
    )
      ? initialRoomId
      : "";

  const [
    actionState,
    formAction,
    submitting,
  ] = useActionState(
    createCheckInAction,
    initialActionState,
  );

  const [selectedRoomId, setSelectedRoomId] =
    useState(initialSelectedRoomId);

  const [guests, setGuests] = useState<
    GuestFormState[]
  >(() => Array.from({ length: booking?.guestCount ?? 1 }, (_, index) => {
    const guest = createEmptyGuest("guest-" + (index + 1));
    if (!index && suggestedGuest) {
      return { ...guest, lastProfileId: suggestedGuest.id, firstName: suggestedGuest.firstName, lastName: suggestedGuest.lastName,
        primaryIdType: suggestedGuest.primaryIdType ?? "" };
    }
    if (index || !booking) return guest;
    const { firstName, lastName, phone, email, nationality } = booking;
    return { ...guest, firstName, lastName, phone, email, nationality };
  }));

  const nextGuestSequence = useRef((booking?.guestCount ?? 1) + 1);

  const [walkInDeparture, setDeparture] = useState("");
  const [confirmedShortening, setConfirmedShortening] = useState("");
  const [walkIn, setWalkIn] = useState(false);
  const [capacity, setCapacity] = useState<{ key: string; remaining: Record<string, number>; error?: string }>();
  const count = guests.length;
  const [now, setNow] = useState(Date.now);
  const currentDay = iso(propertyToday(new Date(now)));
  const earliestIdExpiry = guests.map(guest => storedId(guest, "primary", now, currentDay)?.expiresOn ??
    guest.primaryIdExpiresOn).filter(Boolean).sort()[0];
  const canShorten = !!booking && !!earliestIdExpiry && earliestIdExpiry > today && earliestIdExpiry < booking.departure;
  const shorten = canShorten && confirmedShortening === earliestIdExpiry;
  const departure = booking ? (shorten ? earliestIdExpiry : booking.departure) : walkInDeparture;
  const idExpiresDuringStay = !!earliestIdExpiry && !!departure && departure > earliestIdExpiry;
  const searchKey = canMatchGuests && !booking && departure ? departure + "/" + count : "";
  useEffect(() => {
    if (!searchKey) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const { offers, error } = await searchRooms(today, departure, count);
        if (!cancelled) setCapacity({
          key: searchKey, remaining: Object.fromEntries(offers.map(o => [o.id, o.remaining])), error,
        });
      } catch {
        if (!cancelled) setCapacity({ key: searchKey, remaining: {}, error: "Could not check dates. Change the departure to retry." });
      }
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [searchKey, departure, count, today]);

  const checking = !!searchKey && capacity?.key !== searchKey;
  const availabilityError = searchKey && !checking ? capacity?.error : undefined;
  const options: CheckInRoom[] = rooms.map(room => {
    if (room.status !== "AVAILABLE") return room;
    if (room.remainingCapacity < count) return { ...room, status: "PARTY_TOO_LARGE" };
    if (!searchKey) return room;
    if (checking) return { ...room, status: "CHECKING" };
    if (availabilityError) return { ...room, status: "UNVERIFIED" };
    const remainingCapacity = Math.min(room.remainingCapacity, capacity?.remaining[room.id] ?? 0);
    return remainingCapacity < count ? { ...room, status: "UNAVAILABLE_FOR_DATES" } : { ...room, remainingCapacity };
  });
  const selectedOption = options.find(room => room.id === selectedRoomId);
  const selectedRoom = selectedOption?.status === "AVAILABLE" ? selectedOption : undefined;
  const seniors = guests.filter(g => g.isSeniorCitizen).length;
  const pwd = guests.filter(g => g.pwd).length;
  const quote = useMemo(() => {
    if (!selectedRoom || !departure || idExpiresDuringStay) return null;
    try {
      return priceCharge({
        rate: selectedRoom.baseRatePerNight, taxMode: "INCLUSIVE",
        quantity: nights(dateOnly(today), dateOnly(departure)) * (selectedRoom.type === "DORM" ? count : 1),
        guests: count, seniors, pwd, walkIn,
      });
    } catch { return null; }
  }, [selectedRoom, departure, today, seniors, pwd, count, walkIn, idExpiresDuringStay]);
  // Preserve the chosen dorm beds through a date recheck. Submission still
  // requires an offer covering every night.
  const bedRoom = selectedOption?.status === "CHECKING" ? selectedOption : selectedRoom;

  const largestAvailableCapacity =
    useMemo(() => {
      return Math.max(
        1,
        ...rooms.map(
          (room) => room.remainingCapacity,
        ),
      );
    }, [rooms]);

  const maximumGuestCount =
    selectedRoom?.remainingCapacity ??
    largestAvailableCapacity;

  const [requiredFieldError, setRequiredFieldError] = useState("");
  const documents = requiredDocuments(guests, now, currentDay);
  const hasActiveSession = guests.some(g =>
    storedId(g, "primary", now, currentDay) || (g.isSeniorCitizen && storedId(g, "senior", now, currentDay))
  ) || documents.some(
    ({ upload }) => upload.token && !uploadProblem(upload, now),
  );

  useEffect(() => {
    if (!hasActiveSession || submitting) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [hasActiveSession, submitting]);

  const documentsReady = documents.every(({ upload }) =>
    isUploadReady(upload, now),
  );
  const invalidDocuments = documents.filter(({ upload }) =>
    uploadProblem(upload, now),
  );

  function updateGuest(
    clientId: string,
    patch: Partial<GuestFormState>,
  ) {
    if (patch.nationality || patch.primaryIdExpiresOn || patch.seniorCitizenIdExpiresOn || patch.pwdExpiresOn) setRequiredFieldError("");
    setGuests((currentGuests) =>
      currentGuests.map((guest) => {
        if (guest.clientId !== clientId) return guest;
        return updateGuestDetails(guest, patch);
      }),
    );
  }

  function patchGuestUpload(
    clientId: string,
    uploadType: Side,
    expected: UploadState,
    patch: Partial<UploadState>,
  ) {
    if (patch.deadline) setNow(Date.now());
    const field = `${uploadType}Upload` as const;
    setGuests(current => current.map(guest =>
      guest.clientId === clientId ? updateUpload(guest, field, expected, patch) : guest,
    ));
  }

  function changeGuestCount(
    requestedCount: number,
  ) {
    if (
      !Number.isInteger(requestedCount) ||
      requestedCount < 1
    ) {
      return;
    }

    const nextCount = Math.min(
      requestedCount,
      maximumGuestCount,
    );

    setGuests((currentGuests) => {
      if (nextCount === currentGuests.length) {
        return currentGuests;
      }

      if (nextCount < currentGuests.length) {
        return currentGuests.slice(0, nextCount);
      }

      const guestsToAdd = Array.from(
        {
          length:
            nextCount - currentGuests.length,
        },
        () => {
          const sequence =
            nextGuestSequence.current;

          nextGuestSequence.current += 1;

          return createEmptyGuest(
            `guest-${sequence}`,
          );
        },
      );

      return [...currentGuests, ...guestsToAdd];
    });
  }


  return (
    <form
      action={formAction}
      aria-busy={submitting}
      onSubmit={(event) => {
        const missingNationality = event.currentTarget.querySelector<HTMLButtonElement>("[data-required-nationality-missing]");
        if (missingNationality) {
          event.preventDefault();
          setRequiredFieldError("Select a nationality for each guest.");
          missingNationality.focus();
          return;
        }
        const missingDate = event.currentTarget.querySelector<HTMLButtonElement>("[data-required-date-missing]");
        if (missingDate) {
          event.preventDefault();
          setRequiredFieldError("Choose a valid expiry date for each required ID.");
          missingDate.focus();
          return;
        }
        setRequiredFieldError("");
        const review = event.currentTarget.querySelector<HTMLElement>("[data-guest-review]");
        if (review) {
          event.preventDefault();
          review.focus();
          review.scrollIntoView({ block: "center" });
          return;
        }
        // The browser may have throttled the countdown in a background tab.
        const submittedAt = Date.now();
        const required = requiredDocuments(guests, submittedAt, iso(propertyToday(new Date(submittedAt))));
        if (!quote || !selectedRoom || !required.every(({ upload }) => isUploadReady(upload, submittedAt))) {
          event.preventDefault();
          setNow(submittedAt);
        }
      }}
      className="space-y-6"
    >
      <input
        type="hidden"
        name="roomId"
        value={selectedRoom?.id ?? ""}
      />

      <input
        type="hidden"
        name="guestCount"
        value={guests.length}
      />

      {booking && (
        <>
          <input type="hidden" name="reservationId" value={booking.id} />
          <input type="hidden" name="reservationVersion" value={booking.version} />
        </>
      )}

      {!submitting && actionState.error && (
        <div
          role="alert"
          aria-live="polite"
          className="rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive"
        >
          {actionState.error}
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>
                Stay Information
              </CardTitle>
            </CardHeader>

            <CardContent className="grid gap-4 md:grid-cols-2">
              <StayDates today={today} departure={departure} locked={!!booking} onChange={setDeparture} />
              {(idExpiresDuringStay || canShorten) && <div className="space-y-2 rounded-lg border border-primary/40 bg-accent p-3 text-sm md:col-span-2">
                <p>A guest&apos;s primary ID is valid through <strong>{earliestIdExpiry}</strong>. Check-out must be on or before that date.</p>
                {canShorten && <label className="flex items-start gap-2">
                  <input type="checkbox" name="shortenForIdExpiry" className="mt-1 size-4 shrink-0" checked={shorten}
                    onChange={event => setConfirmedShortening(event.target.checked ? earliestIdExpiry : "")} />
                  <span>Cancel the original reservation ending {booking.departure} and check in through {earliestIdExpiry}.</span>
                </label>}
                {canShorten && isOtaSource(booking.source) && <p>Confirm the revised dates and any prepayment in the booking platform.</p>}
                {!booking && earliestIdExpiry > today && <Button type="button" size="sm" variant="outline"
                  onClick={() => setDeparture(earliestIdExpiry)}>Use {earliestIdExpiry} as check-out</Button>}
              </div>}

              <div className="space-y-2">
                <Label htmlFor="guestCountDisplay">
                  Number of guests *
                </Label>

                <Input
                  id="guestCountDisplay"
                  readOnly={!!booking}
                  type="number"
                  min={1}
                  max={maximumGuestCount}
                  step={1}
                  value={guests.length}
                  onChange={(event) =>
                    changeGuestCount(
                      Number(event.target.value),
                    )
                  }
                  required
                />

                <p className="text-xs text-muted-foreground">
                  {selectedRoom ? "Room " + selectedRoom.roomNumber + " fits up to " : "Up to "}
                  {maximumGuestCount} {maximumGuestCount === 1 ? "guest" : "guests"}
                </p>
              </div>
              {booking && (
                <p className="text-xs text-muted-foreground md:col-span-2">
                  This check-in uses the booked rate. If the lead guest, room, dates, or guest count needs to change,{" "}
                  <Link href={"/reservations/" + booking.id} className="font-medium underline underline-offset-2 hover:text-foreground">
                    amend the reservation
                  </Link>{" "}before continuing.
                </p>
              )}
            </CardContent>
          </Card>

          {guests.map((guest, index) => {
            const prefix = `guests.${index}`;
            const isPrimaryGuest = index === 0;
            const primary = storedId(guest, "primary", now, currentDay);
            const senior = storedId(guest, "senior", now, currentDay);

            return (
              <Card key={guest.clientId}>
                <CardHeader>
                  <CardTitle>
                    Guest {index + 1}
                    {isPrimaryGuest
                      ? " — Primary Guest"
                      : ""}
                  </CardTitle>
                </CardHeader>

                <CardContent className="grid gap-4 md:grid-cols-2">
                  <Field
                    id={`${prefix}.firstName`}
                    name={`${prefix}.firstName`}
                    label="First name"
                    readOnly={!!booking && isPrimaryGuest}
                    value={guest.firstName}
                    onChange={(event) =>
                      updateGuest(
                        guest.clientId,
                        {
                          firstName:
                            event.target.value,
                        },
                      )
                    }
                    autoComplete={
                      isPrimaryGuest
                        ? "given-name"
                        : "off"
                    }
                    required
                  />

                  <Field
                    id={`${prefix}.lastName`}
                    name={`${prefix}.lastName`}
                    label="Last name"
                    readOnly={!!booking && isPrimaryGuest}
                    value={guest.lastName}
                    onChange={(event) =>
                      updateGuest(
                        guest.clientId,
                        {
                          lastName:
                            event.target.value,
                        },
                      )
                    }
                    autoComplete={
                      isPrimaryGuest
                        ? "family-name"
                        : "off"
                    }
                    required
                  />

                  {isPrimaryGuest && (
                    <>
                      <Field
                        id={`${prefix}.phone`}
                        name={`${prefix}.phone`}
                        label="Phone"
                        type="tel"
                        value={guest.phone}
                        onChange={(event) =>
                          updateGuest(
                            guest.clientId,
                            {
                              phone:
                                event.target.value,
                            },
                          )
                        }
                        autoComplete="tel"
                        required
                      />

                      <Field
                        id={`${prefix}.email`}
                        name={`${prefix}.email`}
                        label="Email"
                        type="email"
                        value={guest.email}
                        onChange={(event) =>
                          updateGuest(
                            guest.clientId,
                            {
                              email:
                                event.target.value,
                            },
                          )
                        }
                        autoComplete="email"
                      />
                    </>
                  )}

                  <NationalityPicker name={prefix + ".nationality"} value={guest.nationality} required
                    onChange={nationality => updateGuest(guest.clientId, { nationality })} />
                  <DateField name={prefix + ".dateOfBirth"} label="Date of birth on ID (optional)"
                    today={currentDay} last={currentDay} value={guest.dateOfBirth} clearable
                    onChange={dateOfBirth => updateGuest(guest.clientId, { dateOfBirth })} />

                  {primary ? (
                    <RetainedId side="primary" saved={primary} prefix={prefix} choice={guest.choice}
                      onReplace={() => updateGuest(guest.clientId, { freshPrimary: true, primaryIdExpiresOn: "" })} />
                  ) : (
                    <>
                      <IdTypeField
                        id={prefix + ".primaryIdType"} name={prefix + ".primaryIdType"}
                        value={guest.primaryIdType}
                        onChange={value => updateGuest(guest.clientId, { primaryIdType: value })}
                      />
                      <Field id={prefix + ".primaryIdNumber"} name={prefix + ".primaryIdNumber"}
                        label="ID number" value={guest.primaryIdNumber}
                        onChange={e => updateGuest(guest.clientId, { primaryIdNumber: e.target.value })} required />
                      <ExpiryField field={prefix + ".primaryIdExpiresOn"} label="ID valid through"
                        value={guest.primaryIdExpiresOn} day={currentDay}
                        onChange={value => updateGuest(guest.clientId, { primaryIdExpiresOn: value })} />
                    </>
                  )}

                  {canMatchGuests && (
                    <GuestMatch
                      key={identityKey(guest)}
                      prefix={prefix}
                      guest={guest}
                      lead={isPrimaryGuest}
                      suggestedId={isPrimaryGuest ? suggestedGuest?.id : undefined}
                      lockedName={!!booking && isPrimaryGuest}
                      onChange={patch => updateGuest(guest.clientId, patch)}
                    />
                  )}

                  {!primary && (
                    <div className="space-y-3 md:col-span-2">
                      <input type="hidden" name={prefix + ".primaryUploadSessionToken"} value={guest.primaryUpload.token} />
                      <RefreshNotice saved={guest.choice?.primary} day={currentDay} now={now} />
                      <IdUploadQrSection
                        documentKind="primary"
                        now={now}
                        title={`Upload Guest ${index + 1} ID with phone`}
                        description="Upload a photo of the front of this guest's primary ID."
                        upload={guest.primaryUpload}
                        submitting={submitting}
                        onPatch={patch => patchGuestUpload(guest.clientId, "primary", guest.primaryUpload, patch)}
                      />
                    </div>
                  )}

                  <fieldset className="space-y-2 md:col-span-2">
                    <legend className="font-medium">Guest discount</legend>
                    <div className="flex flex-wrap gap-x-5 gap-y-2">
                      {([["none", "None"], ["senior", "Senior Citizen"], ["pwd", "PWD"]] as const).map(([code, label]) => (
                        <label key={code} className="flex items-center gap-2">
                          <input className="size-4" type="radio" name={prefix + ".discount"} value={code}
                            checked={code === (guest.isSeniorCitizen ? "senior" : guest.pwd ? "pwd" : "none")}
                            onChange={() => updateGuest(guest.clientId, { isSeniorCitizen: code === "senior", pwd: code === "pwd" })} />
                          {label}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  {guest.isSeniorCitizen && <input type="hidden" name={prefix + ".isSeniorCitizen"} value="on" />}
                  {guest.pwd && <input type="hidden" name={prefix + ".pwd"} value="on" />}
                  {guest.pwd && (
                    <div className="grid gap-4 rounded-xl border p-4 md:col-span-2 md:grid-cols-2">
                      <Field id={prefix + ".pwdIdNumber"} name={prefix + ".pwdIdNumber"} label="PWD ID number"
                        maxLength={100} required value={guest.pwdIdNumber}
                        onChange={e => updateGuest(guest.clientId, { pwdIdNumber: e.target.value })} />
                      <ExpiryField field={prefix + ".pwdExpiresOn"} label="PWD ID valid through" day={currentDay}
                        value={guest.pwdExpiresOn} onChange={value => updateGuest(guest.clientId, { pwdExpiresOn: value })} />
                      <label className="flex items-center gap-2 md:col-span-2">
                        <input key={JSON.stringify([identityKey(guest), guest.pwdIdNumber, guest.pwdExpiresOn])} required
                          type="checkbox" name={prefix + ".pwdVerified"} className="size-4" />
                        I verified this guest’s PWD ID and eligibility.
                      </label>
                    </div>
                  )}

                  {guest.isSeniorCitizen && (senior ? (
                    <RetainedId side="senior" saved={senior} prefix={prefix} choice={guest.choice}
                      onReplace={() => updateGuest(guest.clientId, { freshSenior: true, seniorCitizenIdExpiresOn: "" })} />
                  ) : (
                    <div className="space-y-4 rounded-xl border p-4 md:col-span-2">
                      <input type="hidden" name={prefix + ".seniorUploadSessionToken"} value={guest.seniorUpload.token} />
                      <RefreshNotice saved={guest.choice?.senior} day={currentDay} now={now} />
                      <div className="grid gap-4 md:grid-cols-2">
                        <Field id={prefix + ".seniorCitizenIdNumber"} name={prefix + ".seniorCitizenIdNumber"}
                          label="Senior Citizen ID number" value={guest.seniorCitizenIdNumber}
                          onChange={e => updateGuest(guest.clientId, { seniorCitizenIdNumber: e.target.value })} required />
                        <ExpiryField field={prefix + ".seniorCitizenIdExpiresOn"} label="Senior Citizen ID valid through"
                          value={guest.seniorCitizenIdExpiresOn} day={currentDay}
                          onChange={value => updateGuest(guest.clientId, { seniorCitizenIdExpiresOn: value })} />
                      </div>

                      <IdUploadQrSection
                        documentKind="senior"
                        now={now}
                        title={`Upload Guest ${
                          index + 1
                        } Senior Citizen ID`}
                        description="Upload a photo of the front of this guest's Senior Citizen ID."
                        submitting={submitting}
                        upload={
                          guest.seniorUpload
                        }
                        onPatch={(patch) =>
                          patchGuestUpload(
                            guest.clientId,
                            "senior",
                            guest.seniorUpload,
                            patch,
                          )
                        }
                      />
                    </div>
                  ))}
                </CardContent>
              </Card>
            );
          })}
        </div>

        <Card className="h-fit">
          <CardHeader>
            <CardTitle>
              Room Selection
            </CardTitle>
          </CardHeader>

          <CardContent className="space-y-4">
            {checking && <p role="status" className="text-sm text-muted-foreground">Checking availability…</p>}
            {availabilityError && <p role="alert" className="text-sm text-destructive">{availabilityError}</p>}
            {!checking && !availabilityError && !options.some(room => room.status === "AVAILABLE") && (
              <p role="status" className="text-sm text-muted-foreground">
                No rooms available for this party and stay.
              </p>
            )}
            <RoomPicker rooms={options}
              selected={selectedRoom ?? (selectedOption?.status === "CHECKING" ? selectedOption : undefined)}
              locked={!!booking} onSelect={room => setSelectedRoomId(room.id)} />

            {bedRoom?.type === "DORM" && (
              <BedPicker key={bedRoom.id + "-" + guests.length + "-" + bedRoom.beds.join(",")}
                beds={bedRoom.beds}
                guests={guests.map((guest, i) => ({
                  name: (guest.firstName + " " + guest.lastName).trim(), field: "guests." + i + ".bedNumber",
                }))} />
            )}

            <label className="flex items-start gap-2">
              <input type="checkbox" name="walkInDiscount" className="mt-0.5 size-4 shrink-0"
                checked={walkIn} onChange={e => setWalkIn(e.target.checked)} />
              <span>Apply the direct rate (10% off)
                <span className="block text-xs text-muted-foreground">
                  Select only for walk-ins or direct reservations at the full listed rate. Leave unchecked for Booking.com, Agoda, and other travel sites.
                </span>
              </span>
            </label>
            {quote && <div className="space-y-2 rounded-lg bg-muted p-3">
              <input type="hidden" name="quotedAmount" value={quote.amount} />
              <h3 className="font-medium">Room estimate · VAT included</h3>
              {seniors + pwd > 0 && <p className="text-xs text-muted-foreground">
                Senior/PWD · {seniors + pwd} of {count} {count === 1 ? "guest" : "guests"}.
                {" "}20% off each eligible guest’s VAT-free share with valid ID at check-in.
                {seniors + pwd < count && <> Equivalent to {Number((20 * (seniors + pwd) / count).toFixed(2))}%
                  of the room price before VAT. VAT relief is shown separately.</>}
              </p>}
              <BillBreakdown line={quote} />
            </div>}
            {selectedRoom && <p className="text-sm text-muted-foreground">
              Refundable security deposit at check-in{" "}
              <strong className="text-foreground">{pesos(securityDepositAmount(selectedRoom.type === "DORM", count))} cash</strong>.
            </p>}
            {!departure && <p className="text-sm text-muted-foreground">
              Choose a check-out date to verify availability for the entire stay.
            </p>}
            {requiredFieldError && <p role="alert" className="text-sm text-destructive">{requiredFieldError}</p>}
            {!submitting && (invalidDocuments.length > 0 ? (
              <div role="alert" className="text-sm text-destructive">
                Generate a new QR code and upload a new front photo for
                <ul className="list-inside list-disc">
                  {invalidDocuments.map(({ label }) => (
                    <li key={label}>{label}</li>
                  ))}
                </ul>
              </div>
            ) : documents.some(({ upload }) => upload.needsReview) ? (
              <p role="alert" className="text-sm text-primary">Confirm the ID photo for the edited guest details.</p>
            ) : !documentsReady && (
              <p className="text-sm text-muted-foreground">
                Upload the front of each ID that has no valid photo on file.
              </p>
            ))}

            <SubmitButton
              pendingLabel="Creating check-in…"
              className="w-full"
              disabled={!quote || !selectedRoom || !documentsReady || guests.length > maximumGuestCount}
            >
              Continue to Payment
            </SubmitButton>
          </CardContent>
        </Card>
      </div>
    </form>
  );
}

function ExpiryField({ field, label, day, value, onChange }: {
  field: string; label: string; day: string; value: string; onChange: (value: string) => void;
}) {
  return (
    <div>
      <DateField name={field} label={label} today={day} first={day} required compact value={value} onChange={onChange} />
      {value && value < day && <p role="alert" className="mt-1 text-sm text-destructive">
        This ID has expired. Use a valid replacement.
      </p>}
    </div>
  );
}

function RetainedId({ saved, side, prefix, choice, onReplace }: {
  saved: SavedId; side: Side; prefix: string; choice?: GuestChoice; onReplace: () => void;
}) {
  const primary = side === "primary";
  const expiryField = primary ? ".primaryIdExpiresOn" : ".seniorCitizenIdExpiresOn";
  const label = primary ? "Primary ID" : "Senior Citizen ID";
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted p-4 md:col-span-2">
      <input type="hidden" name={prefix + (primary ? ".reusePrimary" : ".reuseSenior")} value="yes" />
      <input type="hidden" name={prefix + expiryField} value={saved.expiresOn!} />
      {primary && <input type="hidden" name={prefix + ".primaryIdType"} value={saved.type!} />}
      <div>
        <p className="font-semibold text-primary">{label} · Front photo on file</p>
        <p>{saved.type?.replaceAll("_", " ")} {saved.maskedNumber} · Valid through {saved.expiresOn}</p>
        <p className="text-sm text-muted-foreground">Using the saved front photo.</p>
      </div>
      {choice?.grant && <IdViewer guest={choice.id} documentKind={side} context={{ kind: "selection", ...choice.grant }} />}
      <Button type="button" variant="outline" onClick={onReplace}>Use new ID or photo</Button>
    </div>
  );
}

function RefreshNotice({ saved, day, now }: { saved?: SavedId | null; day: string; now: number }) {
  if (!saved) return null;
  const reason = saved.reason || (saved.expiresOn && saved.expiresOn < day ? "The saved ID has expired." :
    saved.deadline <= now ? "The photo retention period has ended." : null);
  return reason ? <p role="alert" className="text-sm text-primary">{reason} To continue with new photos, enter the ID details and upload the front.</p> : null;
}

function Field({
  id,
  name,
  label,
  required = false,
  type = "text",
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  id: string;
  name: string;
  label: string;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>
        {label}
        {required ? " *" : ""}
      </Label>

      <Input
        id={id}
        name={name}
        type={type}
        required={required}
        {...props}
      />
    </div>
  );
}

function IdTypeField({
  id,
  name,
  value,
  onChange,
}: {
  id: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>
        ID type *
      </Label>

      <select
        id={id}
        name={name}
        required
        value={value}
        onChange={(event) =>
          onChange(event.target.value)
        }
      >
        <option value="" disabled>
          Select ID type
        </option>

        <option value="PASSPORT">
          Passport
        </option>

        <option value="DRIVER_LICENSE">
          Driver&apos;s license
        </option>

        <option value="NATIONAL_ID">
          National ID
        </option>

        <option value="UMID">
          UMID
        </option>

        <option value="PHILHEALTH">
          PhilHealth ID
        </option>

        <option value="SENIOR_CITIZEN_CARD">
          Senior Citizen card
        </option>

        <option value="OTHER">
          Other
        </option>
      </select>
    </div>
  );
}

function UploadCode({ url }: { url: string }) {
  return <>
    <div className="mx-auto w-fit max-w-full rounded-lg bg-white p-4 [&_svg]:h-auto [&_svg]:max-w-full">
      <QRCodeSVG value={url} size={220} />
    </div>
    <p className="break-all text-xs text-muted-foreground">{url}</p>
  </>;
}

function IdUploadQrSection({
  documentKind,
  now,
  title,
  description,
  upload,
  submitting,
  onPatch,
}: IdUploadQrSectionProps) {
  const onPatchRef = useRef(onPatch);
  const [notice, setNotice] = useState("");
  const signInAgain = "Please sign in again with the staff account that started this check-in.";

  useEffect(() => {
    onPatchRef.current = onPatch;
  }, [onPatch]);

  const problem = uploadProblem(upload, now);
  const seconds = Math.max(0, Math.ceil((upload.deadline - now) / 1000));
  const uploadUrl = upload.token
    ? `${receptionUploadOrigin()}/id-upload/${encodeURIComponent(
        upload.token,
      )}`
    : "";

  async function createUploadSession() {
    const apply = onPatchRef.current;
    try {
      setNotice("");
      apply({
        isCreating: true,
      });

      const startedAt = Date.now();
      const response = await fetch("/api/id-upload-sessions", { method: "POST", headers: { "X-PMS-Upload": "1" } });
      if (response.status === 401 || response.status === 403) {
        throw new Error(signInAgain);
      }
      const result = await response.json().catch(() => null);
      if (!response.ok || !result) throw new Error("Could not reach the QR service. Please try again.");
      if (
        typeof result.token !== "string" ||
        !result.token ||
        !Number.isFinite(result.remainingMs)
      ) {
        throw new Error("Invalid upload session. Please try again.");
      }

      // Use server time remaining, conservatively accounting for request latency.
      apply({
        ...createEmptyUpload(),
        token: result.token,
        deadline: startedAt + result.remainingMs,
      });
    } catch (error: unknown) {
      setNotice(error instanceof Error ? error.message : "Could not create upload session.");
    } finally {
      apply({
        isCreating: false,
      });
    }
  }

  useEffect(() => {
    // Saving consumes the QR session before the payment redirect completes.
    if (submitting || !upload.token || problem || upload.isCreating) return;

    const controller = new AbortController();
    const apply = onPatchRef.current;
    const { signal } = controller;
    let timer: number;
    const retry = "Can't check the upload right now. Keep this QR code open. Retrying automatically…";

    async function checkUploadSession() {
      if (signal.aborted || Date.now() >= upload.deadline) return;
      try {
        const response = await fetch(
          `/api/id-upload-sessions/${encodeURIComponent(upload.token)}`,
          { cache: "no-store", signal },
        );
        const result = await readUploadStatus(response);
        if (signal.aborted) return;
        if (result.state === "missing" || result.state === "expired") {
          setNotice("");
          apply({
            problem: result.state,
            frontVersion: "",
          });
          return;
        }

        if (result.state === "ok") {
          setNotice("");
          const { front } = result;
          if (front !== upload.frontVersion) {
            apply({ frontVersion: front });
          }
        } else {
          setNotice(result.state === "access" ? signInAgain : retry);
        }
      } catch {
        if (signal.aborted) return;
        setNotice(retry);
      }
      timer = window.setTimeout(checkUploadSession, 2000);
    }

    void checkUploadSession();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [submitting, upload.token, upload.deadline, upload.isCreating, problem,
      upload.frontVersion]);

  if (submitting) return (
    <div className="space-y-2 rounded-xl border p-4">
      <h3 className="font-semibold">{title}</h3>
      <p className="text-sm font-medium text-primary">Front photo received</p>
    </div>
  );

  return (
    <div className="space-y-4 rounded-xl border p-4">
      <div>
        <h3 className="font-semibold">
          {title}
        </h3>

        <p className="text-sm text-muted-foreground">
          {description}
        </p>
      </div>

      {notice && <p role="status" className="text-sm text-primary">{notice}</p>}
      {problem && (
        <p className="text-sm text-destructive">
          {problem === "expired" ? "QR code expired." : "Upload session not found."}
          {" "}Generate a new code and upload the front again.
        </p>
      )}

      {!upload.token || problem ? (
        <Button
          type="button"
          onClick={createUploadSession}
          disabled={upload.isCreating}
        >
          {upload.isCreating
            ? "Generating..."
            : problem ? "Generate a new QR" : "Generate QR Code"}
        </Button>
      ) : (
        <div className="space-y-4">
          <p role="timer" className="text-sm font-medium tabular-nums">
            Complete registration within {Math.floor(seconds / 60)}:
            {String(seconds % 60).padStart(2, "0")}
          </p>
          {!upload.frontVersion && <UploadCode url={uploadUrl} />}

          {upload.frontVersion ?
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm font-medium text-primary">Front photo received</p>
              <UploadPreview key={[upload.token, upload.frontVersion].join("/")}
                token={upload.token} documentKind={documentKind} />
              <details className="w-full space-y-2">
                <summary className="cursor-pointer text-sm text-primary">Show upload QR code</summary>
                <UploadCode url={uploadUrl} />
              </details>
              {upload.needsReview && <div className="w-full space-y-2 text-sm">
                <p>Guest details changed. Check that the photo still matches this guest.</p>
                <Button type="button" variant="outline" onClick={() => onPatch({ needsReview: false })}>
                  Confirm photo matches
                </Button>
              </div>}
            </div> :
            <p className="text-sm text-muted-foreground">Waiting for the front photo…</p>}

          <Button
            type="button"
            variant="outline"
            onClick={createUploadSession}
            disabled={upload.isCreating}
          >
            Generate a new QR
          </Button>
        </div>
      )}
    </div>
  );
}
