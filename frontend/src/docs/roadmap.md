# Golden Sky Wave PMS roadmap

## 1. Housekeeping and dorm beds

The [housekeeping workflow](housekeeping.md) covers checkout, cleaning, inspection, numbered dorm beds and maintenance reports. Test one private room and one shared dorm with different staff accounts before using it across shifts.

## 2. Front desk POS, VAT and receipt delivery

The billing engine now posts itemized charges with VAT and discount breakdowns. The cashier can record cash with change, card or GCash, then open a browser-printable receipt. Full Booking.com and Agoda prepayments can be recorded during reservation check-in. Managers can now void mistaken payments and record full refunds on in-house stays. The PMS can send 80 mm ESC/POS receipts to a LAN printer or emulator. Verify the layout and cutter on the physical printer. Receipt emails can be sent with the itemized receipt attached.

1. **Confirm property settings.** Have the hotel's accountant confirm VAT registration, whether room prices include VAT, current invoicing requirements, treatment of direct and OTA sales, and how senior discounts and exemptions apply to mixed parties. Collect examples with expected amounts, document numbering and required business details. Confirm printer model, paper width, front desk device and email sender.
2. **Use one calculation for all outputs.** Show a preview before the cashier accepts payment. Save the rate, nights, units, discounts, applicable taxable and exempt amounts, VAT and final amount as an immutable sale breakdown. Use decimal arithmetic and test rounding against the approved examples. Reprints, resends and reports should read that same saved breakdown.
3. **Complete the sale.** Support cash tendered and change, card and GCash references, and separately recorded OTA prepayments to avoid collecting twice. Make retries safe. Record the employee, payment reference, document number and any correction or reversal.
4. **Deliver the document.** Offer Print, Email, Both or Skip. Test a thermal print layout with the actual printer. Confirm the recipient address before sending. Use a server-side email provider and record delivery status. A printer or email failure must allow retry without another charge or sale. Exclude ID images and identification numbers.
5. **Validate before rollout.** Test private rooms, multiple dorm beds, mixed senior eligibility, online prepayments, voids, refunds, duplicate submissions, failed prints and failed sends. Review the rendered document and calculations with the property accountant before issuing live tax documents.

## 3. Cashier shifts and reporting

The front desk can open one shared shift and reconcile expected and counted cash, with activity linked to the staff member who recorded it. Managers and admins can review closed shifts with cash differences and leave an audit note. **Cashier → Daily sales & VAT** reconciles receipt activity, VAT, exemptions and discounts by Cebu business date. Refunds and voids appear on the date recorded. OTA prepayments and locker deposit cash movements have separate totals. Historical receipts with no saved tax split are shown separately for review.

## 4. Operations and distribution

The Dashboard has a seven-day room calendar for arrivals, departures, projected overnight occupancy and expected housekeeping turnover. Private rooms and dorm beds are shown separately. Staff can open the reservations and stays for each day.

Maintenance issues can be reported, blocked when needed, and closed with a short fix note. Managers and admins can review the history in **Activity → Maintenance**.

The read-only [Aiosell channel calendar](channels.md) compares the PMS with the configured Aiosell property’s inventory and rates. The PMS also has a shared-sandbox push tester and an isolated reservation webhook for the partner application. Complete the external sandbox tests, then verify trial API access and the room and rate plan mappings. Import and reconcile existing and incoming OTA reservations before publishing availability. Match imports by channel and external booking reference, and handle repeat deliveries, amendments and cancellations. Keep the booking source separate from the account that entered it or checked guests in. Author and publish separate OTA rates after the mappings and channel calendars have been validated.

## 5. Guest keycards

The [Lockhub MF308V3 Windows pilot](lockhub-pilot.md) checks the SDK and reads a test card. Verify the encoder, room mapping, card issuance and expiry on one designated test lock before adding issuance and audit history to Stay Details.

## Before live use

Activate and verify the [daily ID photo cleanup](id-photo-cleanup.md) when the PMS hosting is selected. Test database recovery, verify staff permissions and run simultaneous check-in and checkout tests. These checks can proceed alongside POS development.
