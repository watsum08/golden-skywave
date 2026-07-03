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
import { QRCodeSVG } from "qrcode.react";

import {
  createCheckInAction,
  type CreateCheckInState,
} from "@/app/check-ins/new/actions";
import type { AvailableRoom } from "@/app/check-ins/new/page";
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
  availableRooms: AvailableRoom[];
  initialRoomId?: string;
};

type UploadState = {
  token: string;
  isCreating: boolean;
  frontFileKey: string;
  backFileKey: string;
};

type GuestFormState = {
  clientId: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  nationality: string;
  primaryIdType: string;
  primaryIdNumber: string;
  isSeniorCitizen: boolean;
  seniorCitizenIdNumber: string;
  primaryUpload: UploadState;
  seniorUpload: UploadState;
};

type IdUploadQrSectionProps = {
  title: string;
  description: string;
  upload: UploadState;
  onPatch: (patch: Partial<UploadState>) => void;
};

const initialActionState: CreateCheckInState = {
  error: null,
};

function createEmptyUpload(): UploadState {
  return {
    token: "",
    isCreating: false,
    frontFileKey: "",
    backFileKey: "",
  };
}

function createEmptyGuest(
  clientId: string,
): GuestFormState {
  return {
    clientId,
    firstName: "",
    lastName: "",
    phone: "",
    email: "",
    nationality: "",
    primaryIdType: "",
    primaryIdNumber: "",
    isSeniorCitizen: false,
    seniorCitizenIdNumber: "",
    primaryUpload: createEmptyUpload(),
    seniorUpload: createEmptyUpload(),
  };
}

function isUploadReady(
  upload: UploadState,
): boolean {
  return Boolean(
    upload.token &&
      upload.frontFileKey &&
      upload.backFileKey,
  );
}

export function NewCheckInForm({
  availableRooms,
  initialRoomId,
}: NewCheckInFormProps) {
  const initialSelectedRoomId =
    initialRoomId &&
    availableRooms.some(
      (room) => room.id === initialRoomId,
    )
      ? initialRoomId
      : "";

  const [
    actionState,
    formAction,
    isSubmitting,
  ] = useActionState(
    createCheckInAction,
    initialActionState,
  );

  const [selectedRoomId, setSelectedRoomId] =
    useState(initialSelectedRoomId);

  const [guests, setGuests] = useState<
    GuestFormState[]
  >([createEmptyGuest("guest-1")]);

  const nextGuestSequence = useRef(2);

  const selectedRoom = availableRooms.find(
    (room) => room.id === selectedRoomId,
  );

  const largestAvailableCapacity =
    useMemo(() => {
      return Math.max(
        1,
        ...availableRooms.map(
          (room) => room.remainingCapacity,
        ),
      );
    }, [availableRooms]);

  const maximumGuestCount =
    selectedRoom?.remainingCapacity ??
    largestAvailableCapacity;

  const documentsReady = guests.every(
    (guest) => {
      if (!isUploadReady(guest.primaryUpload)) {
        return false;
      }

      if (
        guest.isSeniorCitizen &&
        !isUploadReady(guest.seniorUpload)
      ) {
        return false;
      }

      return true;
    },
  );

  function updateGuest(
    clientId: string,
    patch: Partial<GuestFormState>,
  ) {
    setGuests((currentGuests) =>
      currentGuests.map((guest) =>
        guest.clientId === clientId
          ? {
              ...guest,
              ...patch,
            }
          : guest,
      ),
    );
  }

  function patchGuestUpload(
    clientId: string,
    uploadType: "primary" | "senior",
    patch: Partial<UploadState>,
  ) {
    setGuests((currentGuests) =>
      currentGuests.map((guest) => {
        if (guest.clientId !== clientId) {
          return guest;
        }

        const fieldName =
          uploadType === "primary"
            ? "primaryUpload"
            : "seniorUpload";

        return {
          ...guest,
          [fieldName]: {
            ...guest[fieldName],
            ...patch,
          },
        };
      }),
    );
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

  function selectRoom(room: AvailableRoom) {
    if (
      guests.length > room.remainingCapacity
    ) {
      alert(
        `Room ${room.roomNumber} can currently accept only ${room.remainingCapacity} guest${
          room.remainingCapacity === 1
            ? ""
            : "s"
        }. Reduce the guest count first.`,
      );

      return;
    }

    setSelectedRoomId(room.id);
  }

  return (
    <form
      action={formAction}
      className="space-y-6"
    >
      <input
        type="hidden"
        name="roomId"
        value={selectedRoomId}
      />

      <input
        type="hidden"
        name="guestCount"
        value={guests.length}
      />

      <div>
        <h1 className="text-3xl font-bold">
          New Check-In
        </h1>

        <p className="text-muted-foreground">
          Register every guest, assign a room or
          dorm beds, then continue to payment.
        </p>
      </div>

      {actionState.error && (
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
              <Field
                id="checkInDate"
                name="checkInDate"
                label="Check-in date"
                type="date"
                required
              />

              <Field
                id="expectedCheckOutDate"
                name="expectedCheckOutDate"
                label="Expected check-out date"
                type="date"
                required
              />

              <div className="space-y-2">
                <Label htmlFor="guestCountDisplay">
                  Number of guests *
                </Label>

                <Input
                  id="guestCountDisplay"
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
                  Maximum for the selected room:
                  {" "}
                  {maximumGuestCount}
                </p>
              </div>
            </CardContent>
          </Card>

          {guests.map((guest, index) => {
            const prefix = `guests.${index}`;
            const isPrimaryGuest = index === 0;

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
                  <input
                    type="hidden"
                    name={`${prefix}.primaryUploadSessionToken`}
                    value={
                      guest.primaryUpload.token
                    }
                  />

                  <input
                    type="hidden"
                    name={`${prefix}.seniorUploadSessionToken`}
                    value={
                      guest.seniorUpload.token
                    }
                  />

                  <Field
                    id={`${prefix}.firstName`}
                    name={`${prefix}.firstName`}
                    label="First name"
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

                  <Field
                    id={`${prefix}.nationality`}
                    name={`${prefix}.nationality`}
                    label="Nationality"
                    value={guest.nationality}
                    onChange={(event) =>
                      updateGuest(
                        guest.clientId,
                        {
                          nationality:
                            event.target.value,
                        },
                      )
                    }
                    required
                  />

                  <IdTypeField
                    id={`${prefix}.primaryIdType`}
                    name={`${prefix}.primaryIdType`}
                    value={guest.primaryIdType}
                    onChange={(value) =>
                      updateGuest(
                        guest.clientId,
                        {
                          primaryIdType: value,
                        },
                      )
                    }
                  />

                  <Field
                    id={`${prefix}.primaryIdNumber`}
                    name={`${prefix}.primaryIdNumber`}
                    label="ID number"
                    value={guest.primaryIdNumber}
                    onChange={(event) =>
                      updateGuest(
                        guest.clientId,
                        {
                          primaryIdNumber:
                            event.target.value,
                        },
                      )
                    }
                    required
                  />

                  <div className="md:col-span-2">
                    <IdUploadQrSection
                      title={`Upload Guest ${
                        index + 1
                      } ID with phone`}
                      description="Upload the front and back of this guest's primary ID."
                      upload={
                        guest.primaryUpload
                      }
                      onPatch={(patch) =>
                        patchGuestUpload(
                          guest.clientId,
                          "primary",
                          patch,
                        )
                      }
                    />
                  </div>

                  <div className="flex items-center gap-2 md:col-span-2">
                    <input
                      id={`${prefix}.isSeniorCitizen`}
                      name={`${prefix}.isSeniorCitizen`}
                      type="checkbox"
                      className="size-4"
                      checked={
                        guest.isSeniorCitizen
                      }
                      onChange={(event) =>
                        updateGuest(
                          guest.clientId,
                          {
                            isSeniorCitizen:
                              event.target
                                .checked,
                          },
                        )
                      }
                    />

                    <Label
                      htmlFor={`${prefix}.isSeniorCitizen`}
                    >
                      This guest is eligible for
                      the Senior Citizen discount
                    </Label>
                  </div>

                  {guest.isSeniorCitizen && (
                    <div className="space-y-4 rounded-xl border p-4 md:col-span-2">
                      <Field
                        id={`${prefix}.seniorCitizenIdNumber`}
                        name={`${prefix}.seniorCitizenIdNumber`}
                        label="Senior Citizen ID number"
                        value={
                          guest.seniorCitizenIdNumber
                        }
                        onChange={(event) =>
                          updateGuest(
                            guest.clientId,
                            {
                              seniorCitizenIdNumber:
                                event.target.value,
                            },
                          )
                        }
                        required
                      />

                      <IdUploadQrSection
                        title={`Upload Guest ${
                          index + 1
                        } Senior Citizen ID`}
                        description="Upload the front and back of this guest's Senior Citizen ID."
                        upload={
                          guest.seniorUpload
                        }
                        onPatch={(patch) =>
                          patchGuestUpload(
                            guest.clientId,
                            "senior",
                            patch,
                          )
                        }
                      />
                    </div>
                  )}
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
            {availableRooms.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No rooms or dorm beds are
                available right now.
              </p>
            ) : (
              <div className="space-y-3">
                {availableRooms.map((room) => {
                  const isSelected =
                    selectedRoomId === room.id;

                  return (
                    <button
                      key={room.id}
                      type="button"
                      onClick={() =>
                        selectRoom(room)
                      }
                      className={`w-full rounded-lg border p-4 text-left transition hover:bg-muted ${
                        isSelected
                          ? "border-primary bg-muted"
                          : ""
                      }`}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <p className="font-semibold">
                            Room{" "}
                            {room.roomNumber}
                          </p>

                          <p className="text-sm">
                            {room.type}
                          </p>

                          {room.type ===
                          "DORM" ? (
                            <p className="text-xs">
                              {
                                room.occupiedGuests
                              }{" "}
                              /{" "}
                              {
                                room.totalCapacity
                              }{" "}
                              beds occupied —{" "}
                              {
                                room.remainingCapacity
                              }{" "}
                              remaining
                            </p>
                          ) : (
                            <p className="text-xs">
                              Maximum{" "}
                              {
                                room.totalCapacity
                              }{" "}
                              guests
                            </p>
                          )}
                        </div>

                        <p className="whitespace-nowrap font-semibold">
                          ₱
                          {
                            room.baseRatePerNight
                          }
                          {room.type ===
                          "DORM"
                            ? " / bed"
                            : ""}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {selectedRoom && (
              <div className="rounded-lg border-2 border-green-400 bg-muted p-4 text-sm">
                <p className="font-medium">
                  Selected room
                </p>

                <p>
                  Room{" "}
                  {selectedRoom.roomNumber}
                </p>

                {selectedRoom.type ===
                "DORM" ? (
                  <p>
                    {
                      selectedRoom.remainingCapacity
                    }{" "}
                    bed
                    {selectedRoom.remainingCapacity ===
                    1
                      ? ""
                      : "s"}{" "}
                    currently available
                  </p>
                ) : (
                  <p>
                    Maximum{" "}
                    {
                      selectedRoom.totalCapacity
                    }{" "}
                    guests
                  </p>
                )}

                <p>
                  ₱
                  {
                    selectedRoom.baseRatePerNight
                  }{" "}
                  / night
                  {selectedRoom.type ===
                  "DORM"
                    ? " per bed"
                    : ""}
                </p>
              </div>
            )}

            {!documentsReady && (
              <p className="text-sm text-muted-foreground">
                Every guest must upload both
                sides of their primary ID. Every
                senior guest must also upload both
                sides of their Senior Citizen ID.
              </p>
            )}

            <Button
              type="submit"
              className="w-full"
              disabled={
                isSubmitting ||
                !selectedRoomId ||
                !documentsReady ||
                guests.length >
                  maximumGuestCount
              }
            >
              {isSubmitting
                ? "Creating check-in..."
                : "Continue to Payment"}
            </Button>
          </CardContent>
        </Card>
      </div>
    </form>
  );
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
        className="border-input bg-background ring-offset-background placeholder:text-muted-foreground focus-visible:ring-ring flex h-9 w-full rounded-md border px-3 py-1 text-sm shadow-xs transition-colors focus-visible:ring-1 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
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

function getUploadBaseUrl(): string {
  const configuredUrl =
    process.env.NEXT_PUBLIC_APP_URL?.trim();

  if (!configuredUrl) {
    return "";
  }

  const withoutTrailingSlash =
    configuredUrl.replace(/\/+$/, "");

  if (
    withoutTrailingSlash.startsWith(
      "http://",
    ) ||
    withoutTrailingSlash.startsWith(
      "https://",
    )
  ) {
    return withoutTrailingSlash;
  }

  return `http://${withoutTrailingSlash}`;
}

function IdUploadQrSection({
  title,
  description,
  upload,
  onPatch,
}: IdUploadQrSectionProps) {
  const onPatchRef = useRef(onPatch);

  useEffect(() => {
    onPatchRef.current = onPatch;
  }, [onPatch]);

  const uploadUrl = upload.token
    ? `${getUploadBaseUrl()}/id-upload/${encodeURIComponent(
        upload.token,
      )}`
    : "";

  async function createUploadSession() {
    try {
      onPatchRef.current({
        isCreating: true,
      });

      const response = await fetch(
        "/api/id-upload-sessions",
        {
          method: "POST",
        },
      );

      const responseText =
        await response.text();

      let result: {
        token?: unknown;
        error?: unknown;
      } = {};

      if (responseText) {
        try {
          result = JSON.parse(
            responseText,
          ) as {
            token?: unknown;
            error?: unknown;
          };
        } catch {
          throw new Error(
            "The upload-session API returned an invalid response.",
          );
        }
      }

      if (!response.ok) {
        throw new Error(
          typeof result.error === "string"
            ? result.error
            : "Could not create upload session.",
        );
      }

      if (
        typeof result.token !== "string" ||
        !result.token
      ) {
        throw new Error(
          "The upload-session API did not return a token.",
        );
      }

      onPatchRef.current({
        token: result.token,
        frontFileKey: "",
        backFileKey: "",
      });
    } catch (error: unknown) {
      alert(
        error instanceof Error
          ? error.message
          : "Could not create upload session.",
      );
    } finally {
      onPatchRef.current({
        isCreating: false,
      });
    }
  }

  useEffect(() => {
    if (!upload.token) {
      return;
    }

    let isCancelled = false;

    async function checkUploadSession() {
      try {
        const response = await fetch(
          `/api/id-upload-sessions/${encodeURIComponent(
            upload.token,
          )}`,
          {
            method: "GET",
            cache: "no-store",
          },
        );

        if (!response.ok) {
          return;
        }

        const result =
          (await response.json()) as {
            idFrontFileKey?: unknown;
            idBackFileKey?: unknown;
          };

        if (isCancelled) {
          return;
        }

        const patch: Partial<UploadState> =
          {};

        if (
          typeof result.idFrontFileKey ===
          "string"
        ) {
          patch.frontFileKey =
            result.idFrontFileKey;
        }

        if (
          typeof result.idBackFileKey ===
          "string"
        ) {
          patch.backFileKey =
            result.idBackFileKey;
        }

        if (Object.keys(patch).length > 0) {
          onPatchRef.current(patch);
        }
      } catch (error: unknown) {
        console.error(
          "Could not check ID upload status:",
          error,
        );
      }
    }

    void checkUploadSession();

    const interval = window.setInterval(
      () => {
        void checkUploadSession();
      },
      2_000,
    );

    return () => {
      isCancelled = true;
      window.clearInterval(interval);
    };
  }, [upload.token]);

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

      {!upload.token ? (
        <Button
          type="button"
          onClick={createUploadSession}
          disabled={upload.isCreating}
        >
          {upload.isCreating
            ? "Generating..."
            : "Generate QR Code"}
        </Button>
      ) : (
        <div className="space-y-4">
          <div className="flex justify-center rounded-lg bg-white p-4">
            <QRCodeSVG
              value={uploadUrl}
              size={220}
            />
          </div>

          <p className="break-all text-xs text-muted-foreground">
            {uploadUrl}
          </p>

          <div className="grid gap-4 sm:grid-cols-2">
            <IdPreview
              title="Front ID"
              token={upload.token}
              side="front"
              fileKey={
                upload.frontFileKey
              }
            />

            <IdPreview
              title="Back ID"
              token={upload.token}
              side="back"
              fileKey={
                upload.backFileKey
              }
            />
          </div>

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

function IdPreview({
  title,
  token,
  side,
  fileKey,
}: {
  title: string;
  token: string;
  side: "front" | "back";
  fileKey: string;
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">
        {title}
      </p>

      <div className="flex min-h-40 items-center justify-center overflow-hidden rounded-lg border bg-muted/30">
        {fileKey ? (
          <img
            src={`/api/id-upload-sessions/${encodeURIComponent(
              token,
            )}/image/${side}?v=${encodeURIComponent(
              fileKey,
            )}`}
            alt={title}
            className="max-h-72 w-full object-contain"
          />
        ) : (
          <p className="p-4 text-center text-sm text-muted-foreground">
            Waiting for {side} photo
          </p>
        )}
      </div>

      {fileKey && (
        <p className="text-sm font-medium text-green-600">
          ✓ Uploaded
        </p>
      )}
    </div>
  );
}
