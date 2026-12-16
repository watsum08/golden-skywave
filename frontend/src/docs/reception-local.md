# Local reception PC pilot

Run the PMS, PostgreSQL and private ID photo storage on the reception PC. The local database is the system of record. Reception connects over the hotel LAN, and the receipt printer stays on that LAN. A WAN outage should leave login, availability, check-in, payment recording, printing, checkout and housekeeping available while the PC and LAN are powered. Email delivery and payment-provider authorization still need their respective connections. Use cash or a payment method that reception can independently verify.

## 1. Connect through TeamViewer and transfer the PMS

Book a quiet window at reception with working internet. Have a Windows administrator available for installation prompts. Keep the internet and existing reception software running during the remote setup.

Transfer the PMS source ZIP through TeamViewer File Transfer. Extract it to `C:\GSW-PMS\app` so that `C:\GSW-PMS\app\package.json` and `yarn.lock` are directly inside that folder. The ZIP contains the app and its migrations. The development environment file, database backups and guest photos should stay on your development PC. [TeamViewer file transfer guide](https://www.teamviewer.com/en/global/support/knowledge-base/teamviewer-remote/remote-control/open-a-file-transfer-session/)

## 2. Install Node.js and Yarn

Install the latest Node.js **22.x Windows MSI** matching the PC architecture, normally x64. Keep Corepack selected in the installer. Open a fresh PowerShell window so the new programs are on its PATH. Use Corepack to download Yarn Classic. The `corepack.cmd yarn` command runs Yarn without needing a separate global `yarn` shim. [Node.js 22 downloads](https://nodejs.org/download/release/latest-v22.x/) · [Corepack commands](https://github.com/nodejs/corepack#utility-commands)

```powershell
node.exe --version
corepack.cmd install --global yarn@1.22.22
corepack.cmd yarn --version
Set-Location -LiteralPath 'C:\GSW-PMS\app'
corepack.cmd yarn install --frozen-lockfile
```

Expect Node `v22.x` and Yarn `1.22.22`. Keep internet connected during dependency installation, Prisma generation and the first build.

## 3. Install PostgreSQL and create a local database

1. Download PostgreSQL **17.x for Windows** through the official installer link. Select PostgreSQL Server, pgAdmin and Command Line Tools. Use port **5432** unless another service already uses it. Save the password for the PostgreSQL `postgres` administrator in your password manager. Leave Stack Builder unchecked at the end. [PostgreSQL Windows installer](https://www.postgresql.org/download/windows/)
2. Open **Services** in Windows and confirm the new PostgreSQL service is running. In pgAdmin, connect to the local PostgreSQL server with the administrator password. In Query Tool, run `SHOW listen_addresses;`. It should return `localhost` or an explicit loopback address. If it listens on all interfaces, set `listen_addresses = 'localhost'` in that instance's `postgresql.conf`, then restart only that PostgreSQL service. [PostgreSQL connection settings](https://www.postgresql.org/docs/17/runtime-config-connection.html)
3. In pgAdmin under the local server, right-click **Login/Group Roles → Create → Login/Group Role**. Name it `gsw_pms`. Under **Definition**, set a new password. Under **Privileges**, enable **Can login?** and leave **Superuser** off. [pgAdmin role dialog](https://www.pgadmin.org/docs/pgadmin4/latest/role_dialog.html)
4. Right-click **Databases → Create → Database**. Enter `gsw_pms_pilot` as the database name and select `gsw_pms` as its owner. This puts both the migrations and PMS writes in the local pilot database. Keep PostgreSQL's port closed to incoming LAN connections. [pgAdmin database dialog](https://www.pgadmin.org/docs/pgadmin4/latest/database_dialog.html)

## 4. Set up the pilot on the reception PC

Create `C:\GSW-PMS\data\id-photos`. Restrict the directory in Windows **Properties → Security** to the account running the PMS and authorized administrators. Use disk encryption before storing real ID photos.

From `C:\GSW-PMS\app`, run `notepad.exe .env.local`. Save the file as **.env.local**, with no `.txt` suffix. Enter the following lines. Replace the password placeholder with the **gsw_pms role password**. Percent-encode special characters in that password for the URL or use a long randomly generated password made of letters and digits. Keep the value private.

```dotenv
DATABASE_URL="postgresql://gsw_pms:REPLACE_WITH_ROLE_PASSWORD@127.0.0.1:5432/gsw_pms_pilot"
PMS_ID_PHOTO_DIRECTORY="C:/GSW-PMS/data/id-photos"
NEXT_PUBLIC_APP_URL="http://localhost:3000"
PMS_THERMAL_PRINTER_HOST="192.168.1.100"
PMS_THERMAL_PRINTER_PORT="9100"
PMS_RECEIPT_FROM="Golden Sky Wave <receipt@goldenskywave.com>"
RESEND_API_KEY="REPLACE_WITH_RECEPTION_RESEND_KEY"
```

If you chose a different PostgreSQL port, use it in the connection string. In PowerShell run the two Prisma checks below. The removal command clears any inherited database URL from this shell so Prisma reads the pilot file.

```powershell
Set-Location -LiteralPath 'C:\GSW-PMS\app'
Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
corepack.cmd yarn prisma generate
corepack.cmd yarn prisma migrate status
```

Confirm the status output identifies **gsw_pms_pilot** at **127.0.0.1** before applying migrations. A new database reports pending migrations and may exit with code 1 at this step. If the host or database name differs, correct the configuration before continuing. Run the remaining commands in order and stop to check any unexpected error.

```powershell
corepack.cmd yarn prisma migrate deploy
corepack.cmd yarn prisma db seed
corepack.cmd yarn staff:setup
corepack.cmd yarn build
corepack.cmd yarn start --hostname 127.0.0.1 --port 3000
```

The seed adds the hotel room list and example rates to the pilot. `staff:setup` asks you to create the PMS admin account and enter its password in the terminal. This is a separate account from your PostgreSQL logins. Leave the server window open and use Edge or Chrome on the reception PC to open **http://localhost:3000**. Sign in and check that **Rooms** displays the hotel inventory. Use synthetic stays and ID images throughout. [Secure cookies on localhost](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)

The host and port above are the verified reception printer address. In Resend, create a **Sending access** key for the verified sending domain and enter it locally on the reception PC. Restart the PMS after changing the printer or email settings. [Resend API keys](https://resend.com/docs/dashboard/api-keys/introduction)

### Verify a paid receipt from the PMS

1. Sign in at `http://localhost:3000`. Under **Cashier**, open a test shift. Under **Check-in**, choose an available private room and enter a fictional guest for one night. Generate the primary ID QR, copy the URL printed below it into a second browser tab on the reception PC, and upload a synthetic front image there. Return to the check-in tab, continue to payment, select **Cash**, and record the exact amount.
2. On the **Payment recorded** page, note the receipt number and click **Print to thermal**. Confirm the actual printout has the same receipt number, total, and room as the PMS page.
3. Open **Email receipt**, enter a test inbox you control, confirm the address, then select **Send email** once. The PMS should report that the provider accepted it. Check the inbox for the message and open the attached receipt to verify the same receipt number and total. If it is missing, inspect the send in Resend before clicking again.
4. Check the cashier shift and Activity log for one payment and one receipt email entry.

## 5. Test QR uploads from several phones

For the pilot, use the built-in server on the staff LAN and **synthetic photos only**. Staff continue to sign in at `http://localhost:3000` on the reception PC. Phones open the upload page from the QR and can use their existing camera or browser.

1. Run `ipconfig` on the reception PC and find its LAN IPv4 address. Connect all test phones to the same staff Wi-Fi. If that network isolates devices, use a staff network that allows the phones to reach the PC.
2. In `.env.local`, set `NEXT_PUBLIC_APP_URL="http://192.168.1.50:3000"`, replacing the example IP with the actual address. Stop the PMS with `Ctrl+C`, then rebuild and start it on the LAN. The build is needed because the QR base URL is bundled into the client. [Next.js environment variables](https://nextjs.org/docs/app/guides/environment-variables#bundling-environment-variables-for-the-browser)

   ```powershell
   corepack.cmd yarn build
   corepack.cmd yarn start --hostname 0.0.0.0 --port 3000
   ```

3. If the phone cannot connect, check Windows Firewall and allow TCP 3000 from the staff subnet on the Private profile. Keep access limited to that subnet.
4. Generate a QR in the PMS and scan it from one phone. Generate a fresh QR for the next test photo and try it from a different phone. A QR accepts one photo per upload session. The phones do not need PMS accounts.

Before using real guest IDs over the LAN, use an HTTPS address with a certificate the phones already trust. Plain HTTP sends the photo without transport encryption. A certificate issued by a public CA for a hotel hostname that resolves to the local PC would let multiple phones use the same URL without per-phone certificate installation. Local DNS and valid TLS must still work when the WAN is disconnected. [HTTPS and secure contexts](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts) · [DNS-based certificate validation](https://letsencrypt.org/docs/challenge-types/#dns-01-challenge)

## 6. Prepare for unattended use

Once the pilot passes, set up PostgreSQL and the PMS to start after a Windows reboot and verify access after restarting in a quiet window. Schedule the [local authenticated ID cleanup job](id-photo-cleanup.md) on the reception PC. Start with `corepack.cmd yarn ids:cleanup:preview` against the local pilot. An existing PMS database with R2 photo references needs its matching files migrated and checked before switching storage. Confirm the genuine room rates, opening balances and any existing bookings before going live.

## Test with the WAN disconnected

TeamViewer will disconnect when the hotel loses WAN access. Ask someone at reception to run this part in person or arrange a separate call and agree on how they will reconnect the WAN. Leave the router, hotel Wi-Fi, LAN and printer powered. Turn off cellular data on the test phone so the phone test confirms LAN access.

1. Open the PMS and log in on the reception PC. Open a cashier shift and make a test reservation.
2. Start a check-in, open its QR on the phone and upload a synthetic ID image. Confirm it appears in the PMS and that authorized viewing still adds the watermark.
3. Record a cash payment and print the receipt. Open the same stay again and confirm its folio, receipt number and audit entries persisted. Check out, confirm the room or bed entered the cleaning queue, and close the shift.
4. While the WAN remains disconnected, restart the PMS and verify the test records are still there. Reconnect and test receipt email using an approved test address. If a receipt was recorded during the outage, staff can send it from the same receipt page after service returns.

## Off-site recovery

The development PC tests the same local PostgreSQL workflow as reception. Set `PMS_BACKUP_DIRECTORY` to a private folder outside the app. If the PostgreSQL tools are outside the Windows PATH, set `PMS_POSTGRES_BIN_DIRECTORY` to the folder that contains `pg_dump.exe` and `pg_restore.exe`.

- `yarn backup:local` saves a custom-format snapshot of the local database. It works without internet.
- For the development recovery test, use a separate Neon database named `gsw_pms_dev_recovery` or `recovery` on PostgreSQL 17 or later. Put its TLS connection string in `PMS_NEON_RECOVERY_URL` in `.env.recovery.local`. The backup command uses the direct endpoint for the same Neon compute. `yarn backup:neon` saves a local snapshot first, then refreshes the dedicated Neon recovery database in one transaction. If the upload fails, the local snapshot is still available. A later run will take and upload a new snapshot. [Neon backup and restore tools](https://neon.com/docs/import/migrate-from-postgres)

### Encrypted ID photo recovery

1. Create a dedicated private R2 bucket. Keep public access disabled and create an Object Read & Write token scoped to that one bucket. [Cloudflare R2 API tokens](https://developers.cloudflare.com/r2/api/tokens/)
2. Save the following settings in `.env.photo-backup.local` beside `.env.recovery.local`. If you use the same Cloudflare account and its default endpoint, the backup can derive the endpoint from `R2_ACCOUNT_ID` in `.env.local`.

   ```dotenv
   PMS_R2_PHOTO_BACKUP_BUCKET=""
   PMS_R2_PHOTO_BACKUP_ACCESS_KEY_ID=""
   PMS_R2_PHOTO_BACKUP_SECRET_ACCESS_KEY=""
   PMS_R2_PHOTO_BACKUP_ENDPOINT=""
   PMS_PHOTO_BACKUP_KEY=""
   ```

   Preserve the existing photo backup key if the file already contains one. For a new setup, generate 32 random bytes encoded as base64 with `yarn node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. Store the key separately from the PC in a password manager so it survives a disk failure.
3. Run `yarn backup:neon`. This saves a local PostgreSQL archive, uploads encrypted photos referenced by the same snapshot, then updates Neon. Failed uploads leave the local PMS available and the previous Neon recovery snapshot in place. Run the command again when connectivity returns. The R2 photo deadline is capped at 12 months from the original local file date. Each successful backup run removes expired R2 copies. Schedule backups regularly to keep recovery and expiry cleanup current.
4. To test recovery, restore the matching PostgreSQL snapshot to a separate local installation and configure its private `PMS_ID_PHOTO_DIRECTORY`. Give it the same backup bucket settings and encryption key, then run `yarn restore:photos` from that installation. The command restores eligible photos referenced by the local PostgreSQL database and preserves the original file dates. It leaves existing local files in place. [PostgreSQL backup and restore guide](https://www.postgresql.org/docs/current/backup.html)

## Optional Lockhub UI automation tests

Run this during a quiet part of the TeamViewer session, using the installed Lockhub v8, its usual encoder and an empty private room. The extracted reception ZIP includes `lockhub-test/Reception-Test-Plan.md` with the encoder, card-return, and PMS receipt tests. The Lockhub-only tests can run before the PMS is installed.

1. Open a fresh **Guest Card** dialog and find Lockhub’s process ID in Task Manager. Inspect the controls and check whether the script can write and clear the synthetic guest name. Repeat with the PMS browser covering Lockhub and with Lockhub minimized.
2. Run the timed pywin32 hide test. Check **fresh control discovery** after hiding, then check whether a field selected before hiding can still be written, read back and cleared. Record each result separately. The script restores the selected windows after the test.
3. If reception can spare the encoder, run the pilot's explicit `--issue-test-card` test with a short-lived spare card for the designated empty room. Verify the door and Lockhub issuance history. The card-recycling and checkout-without-card tests use the normal Lockhub controls.

The live PMS-to-Lockhub connection comes after this pilot. If fresh discovery or writing fails when Lockhub is fully hidden, use the covered or minimized state that worked. Once the helper exists, verify that it can select the room and expiry, handle an encoder error, and let a supervisor switch back to manual operation.
