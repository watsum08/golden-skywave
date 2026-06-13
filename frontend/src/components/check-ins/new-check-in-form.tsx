"use client";

import { useActionState, useEffect, useState } from "react";
import type {
  Dispatch,
  InputHTMLAttributes,
  SetStateAction,
} from "react";
import { QRCodeSVG } from "qrcode.react";

import { createCheckInAction } from "@/app/check-ins/new/actions";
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

type IdUploadQrSectionProps = {
  title: string;
  description: string;
  uploadSessionToken: string;
  setUploadSessionToken: Dispatch<SetStateAction<string>>;
  isCreatingUploadSession: boolean;
  setIsCreatingUploadSession: Dispatch<SetStateAction<boolean>>;
  idFrontFileKey: string;
  idBackFileKey: string;
  onFrontUploaded: (fileKey: string) => void;
  onBackUploaded: (fileKey: string) => void;
};

type CreateCheckInState = {
  error: string | null;
};

const initialActionState: CreateCheckInState = {
  error: null,
};

export function NewCheckInForm({
  availableRooms,
  initialRoomId,
}: NewCheckInFormProps) {
  const initialSelectedRoomId =
    initialRoomId &&
    availableRooms.some((room) => room.id === initialRoomId)
      ? initialRoomId
      : "";

  const [actionState, formAction, isSubmitting] = useActionState(
    createCheckInAction,
    initialActionState,
  );

  const [selectedRoomId, setSelectedRoomId] = useState(
    initialSelectedRoomId,
  );

  const selectedRoom = availableRooms.find(
    (room) => room.id === selectedRoomId,
  );

  const [isSeniorCitizen, setIsSeniorCitizen] = useState(false);

  const [guestUploadSessionToken, setGuestUploadSessionToken] =
    useState("");

  const [
    isCreatingGuestUploadSession,
    setIsCreatingGuestUploadSession,
  ] = useState(false);

  const [guestIdFrontFileKey, setGuestIdFrontFileKey] =
    useState("");

  const [guestIdBackFileKey, setGuestIdBackFileKey] =
    useState("");

  const [seniorUploadSessionToken, setSeniorUploadSessionToken] =
    useState("");

  const [
    isCreatingSeniorUploadSession,
    setIsCreatingSeniorUploadSession,
  ] = useState(false);

  const [seniorIdFrontFileKey, setSeniorIdFrontFileKey] =
    useState("");

  const [seniorIdBackFileKey, setSeniorIdBackFileKey] =
    useState("");

  const primaryIdReady = Boolean(
    guestUploadSessionToken &&
      guestIdFrontFileKey &&
      guestIdBackFileKey,
  );

  const seniorIdReady =
    !isSeniorCitizen ||
    Boolean(
      seniorUploadSessionToken &&
        seniorIdFrontFileKey &&
        seniorIdBackFileKey,
    );

  const documentsReady = primaryIdReady && seniorIdReady;

  return (
    <form action={formAction} className="space-y-6">
      <input
        type="hidden"
        name="roomId"
        value={selectedRoomId}
      />

      <input
        type="hidden"
        name="guestUploadSessionToken"
        value={guestUploadSessionToken}
      />

      <input
        type="hidden"
        name="seniorUploadSessionToken"
        value={seniorUploadSessionToken}
      />

      <div>
        <h1 className="text-3xl font-bold">New Check-In</h1>

        <p className="text-muted-foreground">
          Register guest information, then assign an available room.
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
              <CardTitle>Guest Information</CardTitle>
            </CardHeader>

            <CardContent className="grid gap-4 md:grid-cols-2">
              <Field
                id="firstName"
                label="First name"
                autoComplete="given-name"
                required
              />

              <Field
                id="lastName"
                label="Last name"
                autoComplete="family-name"
                required
              />

              <Field
                id="phone"
                label="Phone"
                type="tel"
                autoComplete="tel"
                required
              />

              <Field
                id="email"
                label="Email"
                type="email"
                autoComplete="email"
              />

              <Field
                id="nationality"
                label="Nationality"
                required
              />

              <IdTypeField />

              <Field
                id="idNumber"
                label="ID number"
                required
              />

              <div className="md:col-span-2">
                <IdUploadQrSection
                  title="Upload Guest ID with phone"
                  description="Generate a QR code so the receptionist can take photos of the guest ID using a phone."
                  uploadSessionToken={guestUploadSessionToken}
                  setUploadSessionToken={setGuestUploadSessionToken}
                  isCreatingUploadSession={
                    isCreatingGuestUploadSession
                  }
                  setIsCreatingUploadSession={
                    setIsCreatingGuestUploadSession
                  }
                  idFrontFileKey={guestIdFrontFileKey}
                  idBackFileKey={guestIdBackFileKey}
                  onFrontUploaded={setGuestIdFrontFileKey}
                  onBackUploaded={setGuestIdBackFileKey}
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Stay Information</CardTitle>
            </CardHeader>

            <CardContent className="grid gap-4 md:grid-cols-2">
              <Field
                id="checkInDate"
                label="Check-in date"
                type="date"
                required
              />

              <Field
                id="expectedCheckOutDate"
                label="Expected check-out date"
                type="date"
                required
              />

              <Field
                id="guestCount"
                label="Number of guests"
                type="number"
                min="1"
                step="1"
                defaultValue="1"
                required
              />

              <div className="flex items-end gap-2 pb-2">
                <input
                  id="isSeniorCitizen"
                  name="isSeniorCitizen"
                  type="checkbox"
                  className="size-4"
                  checked={isSeniorCitizen}
                  onChange={(event) =>
                    setIsSeniorCitizen(event.target.checked)
                  }
                />

                <Label htmlFor="isSeniorCitizen">
                  Main guest is senior citizen
                </Label>
              </div>

              {isSeniorCitizen && (
                <div className="space-y-4 rounded-xl border p-4 md:col-span-2">
                  <Field
                    id="seniorCitizenIdNumber"
                    label="Senior Citizen ID number"
                    required
                  />

                  <IdUploadQrSection
                    title="Upload Senior Citizen ID with phone"
                    description="Upload the front and back of the Senior Citizen ID."
                    uploadSessionToken={seniorUploadSessionToken}
                    setUploadSessionToken={
                      setSeniorUploadSessionToken
                    }
                    isCreatingUploadSession={
                      isCreatingSeniorUploadSession
                    }
                    setIsCreatingUploadSession={
                      setIsCreatingSeniorUploadSession
                    }
                    idFrontFileKey={seniorIdFrontFileKey}
                    idBackFileKey={seniorIdBackFileKey}
                    onFrontUploaded={setSeniorIdFrontFileKey}
                    onBackUploaded={setSeniorIdBackFileKey}
                  />
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="h-fit">
          <CardHeader>
            <CardTitle>Room Selection</CardTitle>
          </CardHeader>

          <CardContent className="space-y-4">
            {availableRooms.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No available rooms right now.
              </p>
            ) : (
              <div className="space-y-3">
                {availableRooms.map((room) => (
                  <button
                    key={room.id}
                    type="button"
                    onClick={() => setSelectedRoomId(room.id)}
                    className={`w-full rounded-lg border p-4 text-left transition hover:bg-muted ${
                      selectedRoomId === room.id
                        ? "border-primary bg-muted"
                        : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <p className="font-semibold">
                          Room {room.roomNumber}
                        </p>

                        <p className="text-sm text-muted-foreground">
                          {room.type}
                        </p>

                        <p className="text-xs text-muted-foreground">
                          Maximum{" "}
                          {room.capacityAdults +
                            room.capacityChildren}{" "}
                          guests
                        </p>
                      </div>

                      <p className="whitespace-nowrap font-semibold">
                        ₱{room.baseRatePerNight}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {selectedRoom && (
              <div className="rounded-lg border bg-muted p-4 text-sm">
                <p className="font-medium">Selected room</p>
                <p>Room {selectedRoom.roomNumber}</p>
                <p>₱{selectedRoom.baseRatePerNight} / night</p>
              </div>
            )}

            {!primaryIdReady && guestUploadSessionToken && (
              <p className="text-sm text-muted-foreground">
                Upload both sides of the guest ID before creating the
                check-in.
              </p>
            )}

            {isSeniorCitizen &&
              !seniorIdReady &&
              seniorUploadSessionToken && (
                <p className="text-sm text-muted-foreground">
                  Upload both sides of the Senior Citizen ID before
                  creating the check-in.
                </p>
              )}

            <Button
              type="submit"
              className="w-full"
              disabled={
                isSubmitting ||
                !selectedRoomId ||
                !documentsReady
              }
            >
              {isSubmitting
                ? "Creating check-in..."
                : "Create Check-In"}
            </Button>
          </CardContent>
        </Card>
      </div>
    </form>
  );
}

function Field({
  id,
  label,
  required = false,
  type = "text",
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  id: string;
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
        name={id}
        type={type}
        required={required}
        {...props}
      />
    </div>
  );
}

function IdTypeField() {
  return (
    <div className="space-y-2">
      <Label htmlFor="idType">ID type *</Label>

      <select
        id="idType"
        name="idType"
        required
        defaultValue=""
        className="border-input bg-background ring-offset-background placeholder:text-muted-foreground focus-visible:ring-ring flex h-9 w-full rounded-md border px-3 py-1 text-sm shadow-xs transition-colors focus-visible:ring-1 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
      >
        <option value="" disabled>
          Select ID type
        </option>

        <option value="PASSPORT">Passport</option>
        <option value="DRIVER_LICENSE">
          Driver&apos;s license
        </option>
        <option value="NATIONAL_ID">National ID</option>
        <option value="UMID">UMID</option>
        <option value="PHILHEALTH">PhilHealth ID</option>
        <option value="SENIOR_CITIZEN_CARD">
          Senior Citizen card
        </option>
        <option value="OTHER">Other</option>
      </select>
    </div>
  );
}

function IdUploadQrSection({
  title,
  description,
  uploadSessionToken,
  setUploadSessionToken,
  isCreatingUploadSession,
  setIsCreatingUploadSession,
  idFrontFileKey,
  idBackFileKey,
  onFrontUploaded,
  onBackUploaded,
}: IdUploadQrSectionProps) {
  const uploadUrl = uploadSessionToken
    ? `http://${process.env.NEXT_PUBLIC_APP_URL}/id-upload/${uploadSessionToken}`
    : "";

  async function createUploadSession() {
    try {
      setIsCreatingUploadSession(true);

      const response = await fetch("/api/id-upload-sessions", {
        method: "POST",
      });

      const responseText = await response.text();

      let result: {
        token?: unknown;
        error?: unknown;
      } = {};

      if (responseText) {
        try {
          result = JSON.parse(responseText) as {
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

      if (typeof result.token !== "string" || !result.token) {
        throw new Error(
          "The upload-session API did not return a token.",
        );
      }

      setUploadSessionToken(result.token);
    } catch (error: unknown) {
      alert(
        error instanceof Error
          ? error.message
          : "Could not create upload session.",
      );
    } finally {
      setIsCreatingUploadSession(false);
    }
  }

  useEffect(() => {
    if (!uploadSessionToken) {
      return;
    }

    let isCancelled = false;

    async function checkUploadSession() {
      try {
        const response = await fetch(
          `/api/id-upload-sessions/${encodeURIComponent(
            uploadSessionToken,
          )}`,
          {
            method: "GET",
            cache: "no-store",
          },
        );

        if (!response.ok) {
          return;
        }

        const result = (await response.json()) as {
          idFrontFileKey?: unknown;
          idBackFileKey?: unknown;
        };

        if (isCancelled) {
          return;
        }

        if (typeof result.idFrontFileKey === "string") {
          onFrontUploaded(result.idFrontFileKey);
        }

        if (typeof result.idBackFileKey === "string") {
          onBackUploaded(result.idBackFileKey);
        }
      } catch (error: unknown) {
        console.error(
          "Could not check ID upload status:",
          error,
        );
      }
    }

    void checkUploadSession();

    const interval = window.setInterval(() => {
      void checkUploadSession();
    }, 2_000);

    return () => {
      isCancelled = true;
      window.clearInterval(interval);
    };
  }, [
    uploadSessionToken,
    onFrontUploaded,
    onBackUploaded,
  ]);

  return (
    <div className="space-y-4 rounded-xl border p-4">
      <div>
        <h3 className="font-semibold">{title}</h3>

        <p className="text-sm text-muted-foreground">
          {description}
        </p>
      </div>

      {!uploadSessionToken ? (
        <Button
          type="button"
          onClick={createUploadSession}
          disabled={isCreatingUploadSession}
        >
          {isCreatingUploadSession
            ? "Generating..."
            : "Generate QR Code"}
        </Button>
      ) : (
        <div className="space-y-4">
          <div className="flex justify-center rounded-lg bg-white p-4">
            <QRCodeSVG value={uploadUrl} size={220} />
          </div>

          <p className="break-all text-xs text-muted-foreground">
            {uploadUrl}
          </p>

          <div className="grid gap-4 sm:grid-cols-2">
            <IdPreview
              title="Front ID"
              token={uploadSessionToken}
              side="front"
              fileKey={idFrontFileKey}
            />

            <IdPreview
              title="Back ID"
              token={uploadSessionToken}
              side="back"
              fileKey={idBackFileKey}
            />
          </div>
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
      <p className="text-sm font-medium">{title}</p>

      <div className="flex min-h-40 items-center justify-center overflow-hidden rounded-lg border bg-muted/30">
        {fileKey ? (
          <img
            src={`/api/id-upload-sessions/${encodeURIComponent(
              token,
            )}/image/${side}?v=${encodeURIComponent(fileKey)}`}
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