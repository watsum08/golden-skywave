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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { pesos } from "@/lib/reservations/calendar";
import { isOtaPrepayment, paymentLabels } from "@/lib/payment-methods";
import { cashChange } from "@/lib/tender";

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
  correctionCount = 0,
  drawerOpen = true,
  allowPrepaid = pending && reserved,
}: {
  checkInId: string;
  totalAmount: string;
  primaryGuestEmail: string | null;
  reserved: boolean;
  pending: boolean;
  expectedLines: string;
  correctionCount?: number;
  drawerOpen?: boolean;
  allowPrepaid?: boolean;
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

  const [tendered, setTendered] = useState("");
  const [otaAmount, setOtaAmount] = useState("");
  const isCash = paymentMethod === "CASH";
  const prepaid = isOtaPrepayment(paymentMethod);
  const otaMatches = prepaid && cashChange(otaAmount.trim(), totalAmount)?.change === "0.00";
  const cash = isCash ? cashChange(tendered.trim(), totalAmount) : null;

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
          <input type="hidden" name="correctionCount" value={correctionCount} />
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
              {Object.entries(paymentLabels).filter(([method]) => allowPrepaid || !isOtaPrepayment(method))
                .map(([method, label]) => <option key={method} value={method}>{label}</option>)}
            </select>
          </div>

          {!isCash && (
            <div className="space-y-2">
              <Label htmlFor="referenceNumber">
                {prepaid ? "OTA booking reference" : paymentMethod === "GCASH"
                  ? "GCash reference number"
                  : "Card approval/reference number"}{" "}
                *
              </Label>

              <Input
                key={paymentMethod}
                id="referenceNumber"
                name="referenceNumber"
                maxLength={128}
                required
              />
            </div>
          )}

          <div className="rounded-lg border bg-muted p-4">
            <p className="text-sm text-muted-foreground">
              {prepaid ? "Balance to match" : "Amount to collect"}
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

          {isCash && (
            <div className="space-y-2">
              <Label htmlFor="cashTendered">Cash received (PHP)</Label>
              <div className="flex flex-wrap gap-2">
                <Input id="cashTendered" name="cashTendered" inputMode="decimal"
                  required maxLength={11} value={tendered} className="min-w-32 flex-1"
                  onChange={event => setTendered(event.target.value)} aria-describedby="cash-change" />
                <Button type="button" variant="outline" onClick={() => setTendered(totalAmount)}>
                  Exact amount
                </Button>
              </div>
              <p id="cash-change" aria-live="polite" className="text-sm text-muted-foreground">
                {cash ? <>Change due <strong className="text-foreground">{pesos(cash.change)}</strong></> :
                  tendered.trim() ? "Enter an amount that covers the balance, with up to two decimal places." :
                  "Enter the cash received to calculate change."}
              </p>
            </div>
          )}

          {prepaid && (
            <div className="space-y-2">
              <Label htmlFor="otaAmount">Verified amount paid by the guest (PHP)</Label>
              <Input id="otaAmount" name="otaAmount" inputMode="decimal" maxLength={11} required
                value={otaAmount} onChange={event => setOtaAmount(event.target.value)}
                aria-describedby="ota-payment-help" />
              <p id="ota-payment-help" className="text-sm text-muted-foreground" aria-live="polite">
                {otaAmount.trim() && !otaMatches ? "The prepaid amount must match the full balance." :
                  "Check the guest’s payment in the OTA portal and enter the amount they paid for this stay."}
              </p>
            </div>
          )}
          <SubmitButton pendingLabel="Recording payment…" className="w-full"
            disabled={(!prepaid && !drawerOpen) || (isCash && !cash) || (prepaid && !otaMatches)}>
            {prepaid ? "Record prepayment" : "Complete payment"}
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
