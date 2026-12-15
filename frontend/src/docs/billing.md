# Front desk billing

## Visit workflow

1. Review the quote on **Check-in** before continuing to payment. Private rooms are charged once per night and dorm beds once per guest per night. Converted reservations use the booked rate. Reception can select the 10% option at check-in for a walk-in or direct reservation quoted at the full listed rate. Leave it unchecked for OTA bookings and already reduced rates. The adjustment is posted once on the original accommodation charge.
2. Verify discount eligibility before proceeding. Select one discount per guest. Capture only the front of primary and Senior Citizen IDs. The PMS can reuse the front photo while both the card and the photo are still valid. For PWD eligibility, enter the card number, valid-through date and staff verification for the stay.
3. Open **Rooms → View stay details → Guest folio** to review the itemized bill. During an active stay use **Add a charge or extend the stay**. Post a verified guest’s personal services separately. Laundry uses whole kilograms. The approved VAT-inclusive catalog is in `lib/billing-catalog.ts`.
4. Extra nights start at the previous planned checkout. Check the new date carefully, especially for overdue departures. The system checks availability when posting and uses the current listed rate for the additional nights. The original direct rate does not repeat. A missing or expired discount ID needs review before posting.
5. Use **Settle balance** for the full outstanding amount. Enter the cash received or select **Exact amount**, and check the displayed change before completing payment. The activity log records the cashier, receipt number, cash received and change. Card and GCash require a transaction reference. If the balance changes, verify the stay’s latest payment before collecting again. Reprints show the lines linked to that payment. Posted charges have no self-service reversal in this phase.
6. In **Locker lock deposits**, record ₱100 cash per lock against the guest. Use the same physical lock label consistently. Record each return once. Only a manager or admin can close a lost lock with a reason. Held funds stay separate from sales and cannot offset a bill. Retained cash after a loss needs separate accounting review.
7. Settle all charges and deposits before checkout. The activity log records the staff account and time. Avoid personal information in loss reasons.

## OTA prepayments

At a pending reservation check-in, select **Booking.com prepaid** or **Agoda prepaid** only after verifying that the guest already paid the full balance. Enter the platform booking reference and the guest’s paid amount for the stay. Use the amount paid by the guest, before platform commissions. The PMS compares it with the outstanding folio and issues an acknowledgment. If they differ, review the booking and folio before taking any payment. Additional charges posted later use the regular settlement flow. The dashboard lists the prepayment without adding it to the front desk collection total.

## Payment corrections

Open **Stay Details → Payments → Correct payment** as a manager or admin. Void a payment recorded in error when no funds were received. Record a full refund after returning the money, and enter the provider’s confirmation reference for card, GCash or OTA payments. The PMS records the correction and its reason. It does not move money. The stay remains in-house with the original charges available to settle again. The original receipt remains accessible and is marked voided or refunded.

The dashboard excludes voids from collections. Refunds are shown separately on the day the manager records them. OTA payments and refunds are separate from reception totals. Partial refunds and corrections after checkout are outside this workflow.

## Thermal receipt printing

Open the receipt and choose **Print to thermal** to send it to the configured 80 mm ESC/POS printer. **Browser print** opens the usual print dialog. Reprints use the stored payment and folio lines. Corrected receipts include the voided or refunded label. A print attempt never records another payment.

Set `PMS_THERMAL_PRINTER_HOST` and `PMS_THERMAL_PRINTER_PORT` in the PMS server’s environment and restart the server after changing them. The host must be a local IPv4 address reachable from the server. The current emulator uses port 9100. From `frontend/src`, run `yarn printer:test` to send a fictional sample without using the database.

**Sent** means the server wrote the job to the TCP connection. Check the printer for the receipt before retrying an unconfirmed job. Test paper fit, character rendering and the cutter on the actual printer before relying on it at reception. The 80 mm layout uses DejaVu fonts, itemized amounts, and a QR code for the hotel website. If a printer emulator cannot render ESC/POS raster graphics, set `PMS_THERMAL_PRINTER_FORMAT=text` for a 48-column text receipt.

## Emailing a receipt

On a paid receipt, open **Email receipt**, review the destination address, and confirm it before sending. The guest’s saved email is suggested when available. The message includes a payment summary and the itemized receipt image. The PMS records the latest provider acceptance time and logs each result. After an unconfirmed send, retry from the same form with the same address.

For delivery, configure `RESEND_API_KEY` and `PMS_RECEIPT_FROM` in the server environment. The sender must use a domain verified in Resend. A provider acceptance confirms submission. The provider reports delivery or bounces separately.

## Cashier shifts

Open **Cashier → Open shift** and enter the cash already in the shared drawer. Staff can record payments and cash deposits while that shift is open. OTA prepayments can still be recorded without a shift because the booking platform collected them. Every movement during a shift shows the staff member who recorded it.

Expected cash is the opening cash plus cash payments and locker deposits taken, less cash refunds, voids from the same open shift, and deposits returned. Forfeiting a deposit already in the drawer does not add cash again. Card, GCash, and OTA amounts are shown separately.

The opener or a supervisor can close the shift. Count the drawer, enter the actual amount, and explain any difference. Review the updated totals if activity changes before closing. The PMS preserves closed counts. A later refund belongs to the shift that records it. A later void appears in the activity log and preserves the original closed count. Earlier transactions appear in their existing records and are outside the new shift history.

Managers and admins can open **Cashier → Review cash differences**. **Needs review** shows closed shifts with a discrepancy, oldest first. Open the shift to check its activity and cashier’s reason, then add a note and select **Mark reviewed**. Staff can see the review status on shift records they can access. Reviews record the supervisor and time while preserving the original count and explanation.

## Pricing and review

Amounts are rounded to centavos per posted line. The system treats the listed rate as inclusive of 12% VAT. Selecting the direct rate reduces the entire accommodation charge by 10% before dividing it equally among registered guests. For each verified senior or PWD guest, the PMS removes VAT from their share and applies the 20% benefit. One person cannot claim both senior and PWD benefits.

For a ₱1,500 room shared by two guests, the direct rate is ₱1,350. The regular guest pays ₱675. The verified senior’s ₱675 share becomes ₱602.68 after removing VAT, then ₱482.14 after the ₱120.54 senior discount. The room total is ₱1,157.14. The senior discount equals 10% of the VAT-exclusive direct room rate, with the VAT exemption shown separately.

Use this rate only for the hotel's standard direct price. Promotional offers have separate rules under the BIR and DOT guidance below. Confirm the rate classification with the hotel's tax adviser before live use.

The [BIR senior rules](https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/10/55830) and [DOT PWD circular](https://ncda.gov.ph/disability-laws/dot-memorandum-circular-no-2017-02-series-of-2017-guidelines-on-the-provision-of-the-expanded-benefits-and-privileges-to-persons-with-disability-pursuan-to-republic-act-no-10754-otherwi/) cover qualifying personal use of hotel services. Equal shares across registered occupants and classification of the five catalog services as hotel-provided amenities are implementation assumptions. Confirm these, the proof accepted, and the treatment of forfeited deposits with the hotel's Philippine tax adviser before production. Payment receipts are not BIR-certified fiscal invoices.

## Verification

Run `yarn test:billing` from `frontend/src` for local calculations and fixture-based workflows. The development migrations preserve earlier stay amounts as historical lines with no inferred VAT breakdown. Use the direct database connection for Prisma migrations to avoid retaining session locks in the connection pool.
