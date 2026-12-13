# Golden Sky Wave PMS roadmap

## 1. Housekeeping and dorm beds

The [housekeeping workflow](housekeeping.md) covers checkout, cleaning, inspection, numbered dorm beds and maintenance reports. Test one private room and one shared dorm with different staff accounts before using it across shifts.

## 2. Front desk POS, VAT and receipt delivery

Start this immediately after the housekeeping walkthrough, before cashier closing and financial reports. The current payment page records a payment and opens a browser-printable receipt. The receipt page has no email sender. The existing subtotal and senior discount calculation need an accounting review before adding VAT.

1. **Confirm property settings.** Have the hotel's accountant confirm VAT registration, whether room prices include VAT, current invoicing requirements, treatment of direct and OTA sales, and how senior discounts and exemptions apply to mixed parties. Collect examples with expected amounts, document numbering and required business details. Confirm printer model, paper width, front desk device and email sender.
2. **Use one calculation for all outputs.** Show a preview before the cashier accepts payment. Save the rate, nights, units, discounts, applicable taxable and exempt amounts, VAT and final amount as an immutable sale breakdown. Use decimal arithmetic and test rounding against the approved examples. Reprints, resends and reports should read that same saved breakdown.
3. **Complete the sale.** Support cash tendered and change, card and GCash references, and separately recorded OTA prepayments to avoid collecting twice. Make retries safe. Record the employee, payment reference, document number and any correction or reversal.
4. **Deliver the document.** Offer Print, Email, Both or Skip. Test a thermal print layout with the actual printer. Confirm the recipient address before sending. Use a server-side email provider and record delivery status. A printer or email failure must allow retry without another charge or sale. Exclude ID images and identification numbers.
5. **Validate before rollout.** Test private rooms, multiple dorm beds, mixed senior eligibility, online prepayments, voids, refunds, duplicate submissions, failed prints and failed sends. Review the rendered document and calculations with the property accountant before issuing live tax documents.

## 3. Cashier shifts and reporting

Use recorded sales to reconcile opening cash, collections, refunds and closing counts by employee and payment method. Reconcile daily VAT, exemptions and discounts to issued documents.

## 4. Operations and distribution

Expand maintenance reporting into work orders. Follow with seasonal and channel pricing, then Booking.com and Agoda integration.

## Before live use

Schedule automatic deletion of expired and abandoned ID images, test database recovery, verify staff permissions and run simultaneous check-in and checkout tests. These checks can proceed alongside POS development.
