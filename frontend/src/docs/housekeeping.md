# Housekeeping and dorms

Open **Housekeeping** to see work across floors. The board refreshes every minute and when you return to the tab. Times follow Cebu. Use the room or floor filters, select a stage, or choose **My tasks**. Open tasks for rooms with confirmed arrivals today appear first.

## Checkout and room readiness

- At check-in, reception chooses a numbered bed for every dorm guest. The form suggests available beds. Picking another guest's selection swaps the two choices. The server checks the choices again while holding the room lock. Pending payment holds those beds.
- **Check out** creates one task per private room or one per vacated dorm bed. Cancelling an unpaid stay creates no cleaning task. A future reservation continues to hold capacity by room and dates. An arrival requires enough ready beds at check-in.
- Reception can also use **Request cleaning** for a vacant room or bed. Storage rooms are excluded.
- Reception, managers and admins can select a housekeeper from the staff roster and click **Start cleaning** when the housekeeper begins. Use **Assign only** to schedule the work ahead of time. The front desk can record the whole workflow on the housekeeper’s behalf.
- Click **Mark cleaning finished** when the housekeeper reports completion. Reception, a manager or the administrator can inspect and choose **Approve cleaning** or **Send back**. Until approval, reception cannot check a guest into that unit. A separate maintenance block remains in force.
- **Ready today** shows approvals since Cebu midnight. The activity log records assignments, stage changes and maintenance actions. The start and finish events show the assigned housekeeper and the staff account that recorded each action. No guest names, ID details, rates or payments appear on the housekeeping board.

## Maintenance

Use **Report issue** for a note and optional photo. Keep personal information out of both. A report alone leaves availability unchanged. Front desk staff can block the entire room, including all dorm beds, until the blocking report is resolved. Check existing arrivals and in-house guests before blocking a room. Existing bookings are not cancelled or reassigned automatically.

The server re-encodes each photo as a small JPEG. Signed-in staff can view it while the report is open. Use **Resolve issue** to record a short fix note and close the work. The original issue and fix note are visible to managers and admins under **Activity → Maintenance**, with the staff account and Cebu timestamp. Resolving the report clears the photo from the active database row. Database backup retention is separate.

## Development

Review and apply the housekeeping migration after staff removal, regenerate Prisma, then restart Next.js. Existing dorm stays without bed numbers require reception to confirm beds on **Stay Details**. The migration never guesses a physical bed number.

Run `yarn test:housekeeping` for individual workflow checks and `yarn tsx --test tests/*.test.mjs` for the full offline suite. See the [roadmap](roadmap.md) for POS and VAT work.
