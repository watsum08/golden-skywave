"use client";

import {
  useActionState,
  useState,
} from "react";

import {
  recordPaymentAction,
  type PaymentActionState,
} from "@/app/check-ins/[checkInId]/payment/actions";
import { cancelPendingStayAction } from "@/app/check-ins/[checkInId]/actions";
import { SubmitButton } from "@/components/ui/submit-button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const initialState: PaymentActionState = {
  error: null,
};

export function PaymentForm({
  checkInId,
  totalAmount,
  primaryGuestEmail,
  reserved,
  pending,
  expectedLines,
}: {
  checkInId: string;
  totalAmount: string;
  primaryGuestEmail: string | null;
  reserved: boolean;
  pending: boolean;
  expectedLines: string;
}) {
  const [
    state,
    formAction,
  ] = useActionState(
    recordPaymentAction,
    initialState,
  );

  const [
    paymentMethod,
    setPaymentMethod,
  ] = useState("CASH");

  const requiresReference =
    paymentMethod === "CREDIT_CARD" ||
    paymentMethod === "GCASH";

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Record Payment
        </CardTitle>
      </CardHeader>

      <CardContent className="space-y-6">
        {state.error && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive"
          >
            {state.error}
          </div>
        )}

        <form
          action={formAction}
          className="space-y-4"
        >
          <input type="hidden" name="expectedBalance" value={totalAmount} />
          <input type="hidden" name="expectedLines" value={expectedLines} />
          <input
            type="hidden"
            name="checkInId"
            value={checkInId}
          />

          <div className="space-y-2">
            <Label htmlFor="paymentMethod">
              Payment method *
            </Label>

            <select
              id="paymentMethod"
              name="paymentMethod"
              value={paymentMethod}
              onChange={(event) =>
                setPaymentMethod(
                  event.target.value,
                )
              }
              required
            >
              <option value="CASH">
                Cash
              </option>

              <option value="CREDIT_CARD">
                Credit card
              </option>

              <option value="GCASH">
                GCash
              </option>
            </select>
          </div>

          {requiresReference && (
            <div className="space-y-2">
              <Label htmlFor="referenceNumber">
                {paymentMethod === "GCASH"
                  ? "GCash reference number"
                  : "Card approval/reference number"}{" "}
                *
              </Label>

              <Input
                id="referenceNumber"
                name="referenceNumber"
                required
              />
            </div>
          )}

          <div className="rounded-lg border bg-muted p-4">
            <p className="text-sm text-muted-foreground">
              Amount to collect
            </p>

            <p className="text-2xl font-bold">
              ₱
              {Number(
                totalAmount,
              ).toLocaleString("en-PH", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </p>
          </div>

          <SubmitButton pendingLabel="Recording payment…" className="w-full">
            Complete Payment
          </SubmitButton>
        </form>

        {pending && <div className="border-t pt-4">
          <p className="mb-3 text-xs text-muted-foreground">
            {primaryGuestEmail
              ? `The receipt can later be emailed to ${primaryGuestEmail}.`
              : "No primary-guest email was provided."}
          </p>

          <form
            action={
              cancelPendingStayAction
            }
            onSubmit={(event) => {
              const confirmed =
                window.confirm(
                  reserved ? "Return to the reservation? The room or beds will stay reserved." :
                    "Cancel this pending check-in and release the room or dorm beds?",
                );

              if (!confirmed) {
                event.preventDefault();
              }
            }}
          >
            <input type="hidden" name="origin" value="payment" />
            <input
              type="hidden"
              name="checkInId"
              value={checkInId}
            />

            <SubmitButton
              pendingLabel={reserved ? "Returning to reservation…" : "Cancelling check-in…"}
              variant="outline"
              className="w-full"
            >
              {reserved ? "Return to reservation" : "Cancel Pending Check-In"}
            </SubmitButton>
          </form>
        </div>}
      </CardContent>
    </Card>
  );
}
