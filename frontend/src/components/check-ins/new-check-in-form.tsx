// src/app/check-ins/new/new-check-in-form.tsx

"use client";

import { useState } from "react";
import type { AvailableRoom } from "@/app/check-ins/new/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";

type NewCheckInFormProps = {
  availableRooms: AvailableRoom[];
  initialRoomId?: string;
};

export function NewCheckInForm({
  availableRooms,
  initialRoomId,
}: NewCheckInFormProps) {
  const initialSelectedRoomId =
    initialRoomId && availableRooms.some((room) => room.id === initialRoomId)
      ? initialRoomId
      : "";

  const [selectedRoomId, setSelectedRoomId] = useState(initialSelectedRoomId);

  const selectedRoom = availableRooms.find(
    (room) => room.id === selectedRoomId,
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">New Check-In</h1>
        <p className="text-muted-foreground">
          Register guest information, then assign an available room.
        </p>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Guest Information</CardTitle>
            </CardHeader>

            <CardContent className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="firstName">First name</Label>
                <Input id="firstName" placeholder="Juan" />
              </div>

              <div className="space-y-2">
                <Label htmlFor="lastName">Last name</Label>
                <Input id="lastName" placeholder="Dela Cruz" />
              </div>

              <div className="space-y-2">
                <Label htmlFor="phone">Phone</Label>
                <Input id="phone" placeholder="+63..." />
              </div>

              <div className="space-y-2">
                <Label htmlFor="email">Email optional</Label>
                <Input id="email" type="email" placeholder="guest@email.com" />
              </div>

              <div className="space-y-2">
                <Label htmlFor="nationality">Nationality</Label>
                <Input id="nationality" placeholder="Filipino" />
              </div>

              <div className="space-y-2">
                <Label htmlFor="idType">ID type</Label>
                <Input id="idType" placeholder="Passport, Driver License..." />
              </div>

              <div className="space-y-2">
                <Label htmlFor="idNumber">ID number</Label>
                <Input id="idNumber" placeholder="ID number" />
              </div>

              <div className="space-y-2">
                <Label htmlFor="idPhoto">ID photo</Label>
                <Input id="idPhoto" type="file" accept="image/*" />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Stay Information</CardTitle>
            </CardHeader>

            <CardContent className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="checkInDate">Check-in date</Label>
                <Input id="checkInDate" type="date" />
              </div>

              <div className="space-y-2">
                <Label htmlFor="expectedCheckOutDate">
                  Expected check-out date
                </Label>
                <Input id="expectedCheckOutDate" type="date" />
              </div>

              <div className="space-y-2">
                <Label htmlFor="guestCount">Number of guests</Label>
                <Input id="guestCount" type="number" min="1" defaultValue="1" />
              </div>

              <div className="flex items-end gap-2">
                <input
                  id="isSeniorCitizen"
                  type="checkbox"
                  className="size-4"
                />
                <Label htmlFor="isSeniorCitizen">
                  Main guest is senior citizen
                </Label>
              </div>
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
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-semibold">Room {room.roomNumber}</p>
                        <p className="text-sm text-muted-foreground">
                          {room.type}
                        </p>
                      </div>

                      <p className="font-semibold">
                        ₱{room.baseRatePerNight.toString()}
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
                <p>₱{selectedRoom.baseRatePerNight.toString()} / night</p>
              </div>
            )}

            <Button className="w-full" disabled={!selectedRoomId}>
              Continue
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
