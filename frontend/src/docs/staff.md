# Staff accounts and ID access

## First sign-in

Run commands from `frontend/src`. Use a trusted local terminal. Review the target and pending migrations, apply the staff access and removal migrations and generate the Prisma client. Restart any running Next.js process after generation.

1. Run `yarn staff:setup`. Check the database host and name printed by the command.
2. Press Enter to reuse the existing administrator email, or enter a new one. Reusing the existing account preserves its links to prior stays, reservations and payments.
3. Enter the administrator’s name and a unique password of 15–256 characters twice. Password input is hidden. No password belongs in chat, a command argument or an environment file.
4. Sign in at `/login`. Open your name in the header and select **Staff accounts**. Create a separate account for each employee. Hand over temporary passwords privately. Employees must change them before accessing the PMS.

The database allows only one active administrator. Setup stops if one already exists. Keep the administrator password in a secure password manager. The staff page cannot create, promote, demote, reset, deactivate, reactivate or remove administrators. Use **Change password** for your own account. Legacy viewers need a new role before activation.

## Roles

| Role | Access |
| --- | --- |
| Housekeeping | Room status, [cleaning tasks](housekeeping.md) and maintenance reports with no guest or financial details |
| Receptionist | Dashboard, guests, stays, reservations, payments, limited ID verification, cleaning assignments and inspections |
| Manager | Receptionist access, activity history and restricted ID review |
| Administrator | Manager access plus staff creation, role assignment, password resets, activation, deactivation and removal |

## Removing an employee

Use **Deactivate** to pause access. **Activate** issues a new temporary password.

Choose **Remove account** on an active or inactive employee and confirm the email to permanently remove their login. This signs them out everywhere, clears their email and password hash, and hides them from the staff list. Reusing the email creates a new account. Earlier check-ins, payments, reservations and activity stay linked to the former employee’s name. The activity log records who removed the account and when.

Changing a role, resetting a password or deactivating a staff member revokes their sessions. A password change signs the user out everywhere. Sessions expire after 15 minutes without reported staff activity or 12 hours in total. Automatic dashboard refresh and QR polling do not count as staff activity. Five failed sign-ins lock an account for 15 minutes. Production cookies require HTTPS.

## Verifying primary and senior citizen IDs

- At check-in, select the matching returning guest. Use **View ID** for the primary document, including a senior card used as the primary ID. Select senior discount eligibility to see **View senior ID** for a separate saved card. Each document has its own expiry and photo retention deadline. Preview permission lasts five minutes for the selected profile version and staff session. Review the match again if it expires. Reusing a valid ID does not require opening a preview.
- Receptionists can also open either ID from the current stay or guest profile. The server verifies that the stored front photo matches the active stay. A separate senior card must have been used for that stay's discount.
- Outside a stay, only managers and administrators can review either current retained ID on a profile. Select a reason first. Replaced, deleted, expired and past-retention photos are unavailable.
- QR links accept one pair of uploads for 15 minutes. The phone can send photos without a staff login. Only the employee who created that upload can preview or use it. Use a phone-reachable HTTPS address for real uploads. The loopback development server is accessible only from its own computer.
- Opening either side produces a watermarked preview. The dialog closes after 30 seconds, when the page is hidden or before printing. Screenshots and external cameras remain possible. Keep screens private.
- Managers and administrators can review **Activity log → ID access**. Unauthenticated requests have no staff identity. Upload previews use an upload reference because the guest may not exist yet. The activity log does not store photo keys, document numbers or passwords.

## Before rollout

Use private storage and verify the [scheduled cleanup](id-photo-cleanup.md) for expired photos and abandoned uploads on the hosted PMS. Saved-photo access ends at the retention deadline. The cleanup removes the object on a successful run. Review the separate senior-discount capture workflow and retention policy with the property’s privacy lead before using real documents. Test supported phone camera formats on the deployment host, including HEIC if used. Image decoder support varies by platform.

Run `yarn test:staff` and `yarn tsx --test tests/*.test.mjs` for offline checks. Use separate browser profiles for administrators, receptionists and housekeeping when testing role changes and sign-out. Use fictional documents for end-to-end testing.

## Internal notes

Reception, managers, and admins can add **Stay notes** in Stay Details, **Guest notes** in a guest profile, and **Room notes** from the Rooms board. Use stay notes for this visit, guest notes for information that should carry forward, and room notes for details about the space. Notes keep their author and Cebu timestamp. Add a follow-up entry if something changes. Avoid storing ID numbers or payment card details in notes.
