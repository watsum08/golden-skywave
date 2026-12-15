# Golden Sky Wave reservations

Select **Direct**, **Booking.com**, or **Agoda** when entering a reservation. For a booking site, enter its booking reference. The reservation shows the source and the staff account that first entered it. Older bookings can show **Source not recorded** until staff verify the source. The reservation history records subsequent edits, and **Stay Details** shows who recorded the check-in and when.

Development release for the front desk. The current Rooms screen reports physical occupancy. A reservation promises capacity for particular nights. Keep those two views separate.

## Local setup

The application package is in `frontend/src`. Use Yarn there. The database must contain the reservations migration before testing the integrated Rooms, check-in or payment screens. The migration adds tables and a nullable stay link. Existing walk-ins need no backfill.

- Run `yarn prisma generate`, `yarn tsc --noEmit --incremental false` and `yarn test:reservations` for local checks. The workflow tests replace Prisma with in-memory fixtures.
- For an authorized development database, review all pending migrations and the target before running `yarn prisma migrate deploy`. This applies every pending migration. The SQL includes checks and a partial unique index that schema generation alone cannot install.
- Follow [staff setup](staff.md) to create the first administrator and individual staff accounts. Restart the development server after Prisma client generation. Sign in at `/login` and open `/reservations`.
- Only receptionists, managers and administrators can access reservation pages and actions. Walk-ins, payments, guest profiles and stay details use the same staff session.
- Before rollout, verify migration and rollback on a disposable copy, concurrent last-bed and room-move conflicts with two real sessions, and the complete ID upload, payment, receipt and checkout sequence.

## Returning guests and ID validity

Apply the [ID validity migration](../prisma/migrations/20261212103000_id_validity/migration.sql) before using the updated check-in and profile screens. The date on each document is valid through that calendar day in Cebu. Primary and Senior Citizen ID capture requires the number, expiry date, and a front photo. A PWD discount requires the card number, expiry date, and staff verification. Existing records without an expiry date need one refresh. Never infer document expiry from the photo retention date.

After reception selects a profile, each eligible document reuses its saved front photo and original deadline. The server checks that object in R2. If the guest replaced a still-valid document, choose **Use new ID or photos**. A senior discount still requires selecting eligibility. Replacing only one ID leaves the other ID's retention unchanged.

The reuse deadline starts at upload session creation and uses `ID_IMAGE_RETENTION_MONTHS` (default 12, maximum 12). Earlier expiry prevents reuse but does not change the photo deadline. The [scheduled ID photo cleanup](id-photo-cleanup.md) removes photos after their retention deadline and clears abandoned uploads. Set up and verify the schedule on the hosted PMS before handling real documents.

## Booking rules

- One assigned private room or one block of beds in a single dorm per booking. A party spanning rooms needs separate confirmations. Dorm beds are interchangeable.
- Use the property's local calendar (Asia/Manila) and PHP. Save the nightly rate at confirmation. Collect the full balance at arrival using the existing payment screen. No deposits or temporary holds in this release.
- The named lead guest is expected to arrive. Require a phone number or email. Capture identification and verify senior discounts at check-in. A booking alone never creates a Guest or stores ID photos.
- A receptionist explicitly records a cancellation or no-show. A missed arrival stays visible until resolved. Do not silently release a pending payment.

## Front desk workflow

| Screen | Staff action | Result |
| --- | --- | --- |
| /reservations | Open Arrivals today, Upcoming, Needs attention, or All. Filter by date range, room, or status. Search by confirmation code or lead guest. | Show arrival, departure, lead guest, room, guests or beds, quoted subtotal, status and next action. Sort by arrival then room. Include overdue arrivals, pending payments and rooms that need attention in Needs attention. |
| /reservations/new | Enter arrival, departure and party size. Choose from rooms available for the entire stay. Enter lead guest and contact details. | Review nights, units, PHP rate and subtotal. Explain any rate change before saving. Confirm once and show the booking code. If capacity changed, keep the form and show alternatives. |
| /reservations/[id] | Review details and history. Amend dates, party size, contact or room, cancel with a reason, or mark a missed arrival. | An amendment either succeeds in full or keeps the original allocation. Show a changed quote before acceptance. Do not change the booked rate for contact-only edits. |
| Arrival | Choose Start check-in on the due booking. | Open /check-ins/new?reservationId=… with room, dates, party and lead contact prefilled. Use the existing primary and senior ID flow. Leaving this form keeps the reservation intact. |
| Payment | Submit registration once. Resume from either Rooms or Reservations. | The existing pending stay owns capacity. Recording payment opens the receipt. Link the reservation to stay details for checkout and history. |

The server identifies the employee from their session. Keep list data limited to operational fields and contact details on the protected detail screen.

## State and capacity

| Stored reservation status | Event | Result |
| --- | --- | --- |
| New | Confirm available inventory | CONFIRMED reserves the requested nights. |
| CONFIRMED | Edit | Remains CONFIRMED after validation and a version check. |
| CONFIRMED | Submit check-in | Set CONVERTED and insert a linked PENDING_PAYMENT stay in the same transaction. |
| CONVERTED | Payment or checkout | Keep CONVERTED. Display Pending payment, Checked in or Checked out from the linked stay. |
| CONVERTED | Cancel an unpaid attempt | Cancel the stay and restore CONFIRMED atomically. Label this action "Return to reservation". Explain that the booking remains held. To release inventory, cancel the restored booking explicitly. |
| CONFIRMED | Cancel or mark no-show | Set CANCELLED or NO_SHOW, record actor, time and reason, release remaining nights. These states are final. |

Only start a stay for today's arrival. For early or late arrivals, amend dates first. Allow a no-show after the arrival day ends in property time. Direct walk-ins have no reservation ID. Cancelling their pending payment keeps its existing release behavior. Both existing cancellation actions must use the same transaction logic.

### Nightly availability

1. Use calendar dates with arrival inclusive and departure exclusive. Reject invalid dates, past arrivals, departure on or before arrival, and nonpositive party size. For storage, match the current date-only parser's UTC-midnight representation. Compute "today" in property time.
2. Load overlapping CONFIRMED reservations and PENDING_PAYMENT or CHECKED_IN stays for the room. Overlap means existing start < requested departure and existing end > requested arrival. Treat a null stay end as open-ended. Exclude the booking being edited or converted by its verified ID only. Cancelled attempts and converted reservations contribute zero.
3. Block MAINTENANCE and OUT_OF_ORDER until cleared. CLEANING blocks physical check-in. Open [housekeeping tasks](housekeeping.md) also hold specific dorm beds until inspection approval. Do not infer future availability from today's OCCUPIED or FULL flag. Recheck physical capacity at arrival, including overdue guests still in house. Flag a conflict for reassignment if an expected departure has not happened.
4. Private rooms need zero overlapping allocations and a party within capacity. For dorms, add guests per night and use the busiest night. With six beds, two bookings of four on consecutive nights leave two beds for a two-night booking. Summing both bookings would incorrectly reject it.
5. The same checks apply to a walk-in's entire stay, extensions, date changes and room moves. Keep the physical Rooms counts restricted to active stays. Show upcoming arrivals separately. A confirmed booking never sets Room.status to OCCUPIED.
6. Quote = nightly rate × nights × units, using Prisma Decimal. Units are one for private rooms and party size for dorms. Read the booked rate on conversion. Apply the existing verified senior discount only once in createCheckInAction.

## Storage

See [Prisma schema](../prisma/schema.prisma) and the [PostgreSQL migration](../prisma/migrations/20261212090000_reservations/migration.sql). Reservation owns the quote and dates. ReservationEvent records each version and its actor. CheckIn links attempts to the reservation. Multiple cancelled attempts are allowed. At most one non-cancelled stay can reference a reservation, including after checkout.

## Write contract and rollout

- Use one shared availability function for search and transactional checks. Search is advisory. Every capacity-changing writer locks the affected Room rows in sorted ID order, then locks any existing Reservation and CheckIn rows in that order. Re-read assignments and versions under lock. Retry the entire serializable transaction on a serialization conflict with a bounded retry count. Align existing check-in-first cancellation and checkout locks before enabling reservations.
- Confirm with a stable requestId per submission. On replay, return the original booking only for the same authorized actor and payload. Reject different data under a reused key. Compare the expected reservation version on changes. Append an event with actor and resulting status for every version, including creation and edits. Keep ID images and contact values out of event reasons.
- At handoff, verify status, dates, assigned room, party size and rate server-side. Validate IDs and consume the tokens in the existing stay transaction. If already converted, take staff to the linked stay. Rollback leaves the booking and uploads usable until their usual deadlines. Refresh Rooms, Reservations, booking detail and stay pages after commit.

### Acceptance cases

| Scenario | Expected result |
| --- | --- |
| Two receptionists confirm the last bed concurrently | One confirmation, one refreshed conflict. Retrying a successful request returns the same code. |
| A private booking ends on the next arrival date | The next booking is allowed. An occupant still in the room blocks physical check-in. |
| A walk-in overlaps a future reservation only on the final night | Reject the walk-in if that night exceeds capacity. |
| Move a booking to a room that fills while editing | No partial move. Original room and dates remain held. |
| Submit an expired ID, then retry with new photos | The failure keeps CONFIRMED. Success counts the party once and links a single pending stay. |
| Cancel pending, retry, then pay | Old attempt stays cancelled. Capacity remains held once throughout. Only the successful attempt receives payment. |
| Cancel, mark no-show, or convert from a stale tab | A version or status conflict prevents overwriting the newer decision. |
