# Front desk billing

## Visit workflow

1. Review the quote on **Check-in** before continuing to payment. Private rooms are charged once per night and dorm beds once per guest per night. Converted reservations use the booked rate. Select the 10% option only for eligible direct walk-ins paying the full listed rate.
2. Verify discount eligibility before proceeding. The current PWD workflow records the desk verification, number and expiry for this stay. A PWD photo is not collected separately. Existing Senior Citizen ID capture and retention still apply.
3. Open **Rooms → View stay details → Guest folio** to review the itemized bill. During an active stay use **Add a charge or extend the stay**. Post a verified guest’s personal services separately. Laundry uses whole kilograms. The approved VAT-inclusive catalog is in `lib/billing-catalog.ts`.
4. Extra nights start at the previous planned checkout. Check the new date carefully, especially for overdue departures. The system checks availability when posting and uses the current listed rate for the additional nights. The original direct rate does not repeat. A missing or expired discount ID needs review before posting.
5. Use **Settle balance** for the full outstanding amount. Refresh before handling cash if another desk has changed the bill. Reprints show the lines linked to that payment. Posted charges have no self-service reversal in this phase.
6. In **Locker lock deposits**, record ₱100 cash per lock against the guest. Use the same physical lock label consistently. Record each return once. Only a manager or admin can close a lost lock with a reason. Held funds stay separate from sales and cannot offset a bill. Retained cash after a loss needs separate accounting review.
7. Settle all charges and deposits before checkout. The activity log records the staff account and time. Avoid personal information in loss reasons.

## Pricing and review

Amounts are rounded to centavos per posted line. The system treats the listed rate as inclusive of 12% VAT. Selecting the direct rate reduces the entire accommodation charge by 10% before dividing it equally among registered guests. For each verified senior or PWD guest, the PMS removes VAT from their share and applies the 20% benefit. One person cannot claim both senior and PWD benefits.

For a ₱1,500 room shared by two guests, the direct rate is ₱1,350. The regular guest pays ₱675. The verified senior’s ₱675 share becomes ₱602.68 after removing VAT, then ₱482.14 after the ₱120.54 senior discount. The room total is ₱1,157.14. The senior discount equals 10% of the VAT-exclusive direct room rate, with the VAT exemption shown separately.

Use this rate only for the hotel's standard direct price. Promotional offers have separate rules under the BIR and DOT guidance below. Confirm the rate classification with the hotel's tax adviser before live use.

The [BIR senior rules](https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/10/55830) and [DOT PWD circular](https://ncda.gov.ph/disability-laws/dot-memorandum-circular-no-2017-02-series-of-2017-guidelines-on-the-provision-of-the-expanded-benefits-and-privileges-to-persons-with-disability-pursuan-to-republic-act-no-10754-otherwi/) cover qualifying personal use of hotel services. Equal shares across registered occupants and classification of the five catalog services as hotel-provided amenities are implementation assumptions. Confirm these, the proof accepted, and the treatment of forfeited deposits with the hotel's Philippine tax adviser before production. Payment receipts are not BIR-certified fiscal invoices.

## Verification

Run `yarn test:billing` from `frontend/src` for local calculations and fixture-based workflows. The development migrations preserve earlier stay amounts as historical lines with no inferred VAT breakdown. Use the direct database connection for Prisma migrations to avoid retaining session locks in the connection pool.
