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
import { cashChange, cashCollection, cashCollectionTotal } from "@/lib/tender";
import { GcashProofUpload } from "./gcash-proof-upload";

const initialState: PaymentActionState = {
  error: null,
};

export function PaymentForm({
  checkInId,
  cashierId,
  cashierName,
  totalAmount,
  primaryGuestEmail,
  reserved,
  pending,
  expectedLines,
  correctionCount = 0,
  drawerOpen = true,
  allowPrepaid = pending && reserved,
  depositAmount,
}: {
  checkInId: string;
  cashierId: string;
  cashierName: string;
  totalAmount: string;
  primaryGuestEmail: string | null;
  reserved: boolean;
  pending: boolean;
  expectedLines: string;
  correctionCount?: number;
  drawerOpen?: boolean;
  allowPrepaid?: boolean;
  depositAmount?: string;
}) {
  const [
    state,
    formAction,
    submitting,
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
  const [cashConfirmation, setCashConfirmation] = useState("");
  const [proofId, setProofId] = useState("");
  const isCash = paymentMethod === "CASH";
  const isGcash = paymentMethod === "GCASH";
  const prepaid = isOtaPrepayment(paymentMethod);
  const otaMatches = prepaid && cashChange(otaAmount.trim(), totalAmount)?.change === "0.00";
  const collectionTotal = cashCollectionTotal(totalAmount, depositAmount);
  const cash = isCash ? cashCollection(tendered.trim(), totalAmount, depositAmount) : null;
  const confirmedAmount = isCash ? cash?.tendered : depositAmount;
  const confirmationKey = [cashierId, paymentMethod, totalAmount, depositAmount, confirmedAmount].join("|");
  const cashConfirmed = cashConfirmation === confirmationKey;
  const needsCashConfirmation = isCash || !!depositAmount;
  const heading = prepaid ? (depositAmount ? "Cash to collect at check-in" : "Balance to match") : "Amount to collect";
  const displayAmount = prepaid ? (depositAmount ?? totalAmount) : collectionTotal;

  function updateTendered(amount: string) {
    setTendered(amount);
    setCashConfirmation("");
  }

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
          {needsCashConfirmation && <input type="hidden" name="expectedCashierId" value={cashierId} />}
          {depositAmount && <input type="hidden" name="securityDepositAmount" value={depositAmount} />}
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
              disabled={submitting}
              onChange={event => {
                setProofId("");
                setCashConfirmation("");
                setPaymentMethod(event.target.value);
              }}
              required
            >
              {Object.entries(paymentLabels).filter(([method]) =>
                method !== "KEYCARD_DEPOSIT" && (allowPrepaid || !isOtaPrepayment(method)))
                .map(([method, label]) => <option key={method} value={method}>{label}</option>)}
            </select>
          </div>

          <div className="rounded-lg border bg-muted p-4">
            <p className="text-sm text-muted-foreground">{heading}</p>
            <p className="text-2xl font-bold">{pesos(displayAmount)}</p>
            {depositAmount && (
              <dl className="mt-3 space-y-1 border-t pt-3 text-sm">
                <div className="flex justify-between gap-3">
                  <dt>{prepaid ? "Prepayment to verify" : "Stay payment"} · {paymentLabels[paymentMethod as keyof typeof paymentLabels]}</dt>
                  <dd>{pesos(totalAmount)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>Refundable deposit · Cash</dt>
                  <dd>{pesos(depositAmount)}</dd>
                </div>
              </dl>
            )}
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

          {isGcash && <GcashProofUpload checkInId={checkInId} proofId={proofId} onProof={setProofId} disabled={submitting} />}

          {isCash && (
            <div className="space-y-2">
              <Label htmlFor="cashTendered">{depositAmount ? "Total cash received, including deposit (PHP)" : "Cash received (PHP)"}</Label>
              <div className="flex flex-wrap gap-2">
                <Input id="cashTendered" name="cashTendered" inputMode="decimal"
                  required maxLength={depositAmount ? 12 : 11} value={tendered} className="min-w-32 flex-1"
                  onChange={event => updateTendered(event.target.value)} aria-describedby="cash-change" />
                <Button type="button" variant="outline" onClick={() => updateTendered(collectionTotal)}>
                  Exact amount
                </Button>
              </div>
              <p id="cash-change" aria-live="polite" className="text-sm text-muted-foreground">
                {cash ? <>Change due <strong className="text-foreground">{pesos(cash.payment.change)}</strong></> :
                  tendered.trim() ? "Enter an amount that covers the total to collect, with up to two decimal places." :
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
          {needsCashConfirmation && <div className="rounded-lg border p-4">
            <label className="flex items-start gap-2 text-sm font-medium">
              <input type="checkbox" name={isCash ? "cashReceivedConfirmed" : "securityDepositConfirmed"}
                required disabled={isCash && !cash} className="mt-0.5 size-4 shrink-0"
                checked={cashConfirmed} onChange={event => setCashConfirmation(event.target.checked ? confirmationKey : "")} />
              <span>
                I, {cashierName}, confirm I received {confirmedAmount ? pesos(confirmedAmount) : "the amount entered above"} in cash
                {depositAmount && (isCash ? " for the stay payment and refundable security deposit" : " for the refundable security deposit")}.
              </span>
            </label>
          </div>}
          <SubmitButton pendingLabel="Recording payment…" className="w-full"
            disabled={((!!depositAmount || !prepaid) && !drawerOpen) || (needsCashConfirmation && !cashConfirmed) ||
              (isCash && !cash) || (isGcash && !proofId) || (prepaid && !otaMatches)}>
            {pending ? "Complete check-in" : prepaid ? "Record prepayment" : "Complete payment"}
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
