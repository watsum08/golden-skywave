# Automatic ID photo cleanup

For the reception-PC deployment, schedule the job on that PC and use its configured private photo directory. See the [local reception pilot](reception-local.md) for setup and outage testing.

The cleanup scans `guest-ids/sessions/` in the configured private photo store. It covers primary and senior ID photos, plus older PWD and back-side photos. It keeps a photo while any guest profile or stay still has a valid retention deadline for that file. A legacy record with no deadline gets up to 12 calendar months from the object’s storage date. An ID’s own expiration date controls whether staff can reuse it. The saved photo retention deadline controls storage cleanup.

Unattached photos and expired QR sessions are eligible after a 24-hour grace period. A photo copied from a completed session to an active guest profile or stay follows its saved photo deadline. The cleanup clears references after deletion succeeds. It leaves failed deletions available for the next run. Room, stay, guest, document-number and billing records stay in place. **Activity → ID access** shows totals under **System** when the job does work. Those entries contain counts only.

## Preview before scheduling

From `frontend/src`, use the intended database and R2 settings in `.env.local` and run:

```powershell
yarn ids:cleanup:preview
```

Review the counts of eligible photos and expired sessions. This command reads the database and R2 listing without deleting files or updating records. Keep database and bucket settings pointed at the same environment.

## Schedule on the hosted PMS

This job is designed for a cloud scheduler so reception’s internet, power and PC availability do not control cleanup. Once the PMS is hosted:

1. Configure a strong `CRON_SECRET` in the PMS server environment and store the same value as a secret in the scheduler. The PMS server needs list and delete access to its private R2 bucket. [Cloudflare R2 S3 API](https://developers.cloudflare.com/r2/api/s3/api/)
2. Send a test `GET /api/jobs/id-photo-cleanup?dryRun=1` to the hosted PMS with `Authorization: Bearer <CRON_SECRET>`. Compare the returned counts with the command-line preview.
3. Schedule `GET /api/jobs/id-photo-cleanup` with the same header once a day. For example, `0 19 * * *` UTC runs at 03:00 Cebu time. Use the hosting provider’s scheduler or a managed HTTP scheduler. Vercel can send this header from its Cron Jobs once a schedule is configured there. [Vercel cron authentication](https://vercel.com/docs/cron-jobs/manage-cron-jobs)
4. Check for HTTP `200` and review the activity log. `401` means the request failed authentication. `503` means the job could not complete or some files need another attempt. Configure the scheduler to report failures and keep the next daily run enabled.

Access to photos ends at their recorded deadline. Physical deletion occurs on a successful cleanup run, so scheduling delays or provider outages can delay deletion. The [encrypted R2 recovery backup](reception-local.md#encrypted-id-photo-recovery) removes expired recovery copies during `yarn backup:neon`. Keep both jobs scheduled if you use photo backups.
