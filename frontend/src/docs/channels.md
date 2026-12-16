# Booking channels through Aiosell

Managers and admins can open **Reservations → Channel calendar** to compare 14 nights. Select the PMS room type, then select the corresponding Aiosell room type and rate plan. The preview fetches availability and rates for the configured Aiosell property. Aiosell rates use the property currency and the PMS base rates remain separate. PMS counts include booked and in-house stays, pending payments, whole-room maintenance blocks and today's housekeeping readiness.

The preview displays the Booking.com room type IDs and listed quantities from Golden Sky Wave’s Extranet snapshot as a reference. Booking.com lists 18 mixed dorm beds, while the PMS has 27 physical mixed dorm beds across rooms 302, 307 and 407. Confirm the Aiosell room code and bed pool during mapping. Use Aiosell’s own room and rate-plan codes for its API. The Aiosell feed is a property calendar, so verify live prices and availability on the OTA extranet separately.

## Sandbox tests before the partner application

Sign in to the [Aiosell API docs](https://apidocs.aiosell.com/), choose **PMS → Aiosell Channel Manager**, and copy the shared sandbox Basic Auth values into `frontend/src/.env.local`. The PMS sandbox command always targets property `sandbox-pms` and partner `sample-pms`.

```dotenv
AIOSELL_SANDBOX_USERNAME=
AIOSELL_SANDBOX_PASSWORD=
```

From `frontend/src`, fetch the sandbox mapping first:

```powershell
yarn aiosell:sandbox mapping
```

If the command reports an authorization error, run **Get Property / Mapping Details** in the signed-in Aiosell Sandbox with hotel `sandbox-pms` and partner `sample-pms`. If that succeeds, verify the current shared API credentials in the two variables above. The dashboard login and reservation webhook use separate credentials. If the browser sandbox also rejects the mapping request, ask Aiosell to verify access to the shared sandbox. Keep the test pending until the PMS command returns the mapping.

Choose an active sandbox room, one of its rate plans, a test date and a sandbox channel mapped for both rates and inventory. The following command sends the four test updates for one date. Substitute values from the mapping if they differ, and keep the chosen inventory at or below the sandbox room count.

```powershell
yarn aiosell:sandbox push YYYY-MM-DD executive executive-s-ep 5 1749 agoda
```

The command reports each successful push and reads the inventory and nightly rate back through the API. Confirm the values and the restriction changes in the Aiosell Sandbox calendar. If the read-back hasn’t caught up, check the calendar before repeating the push. The shared sandbox can also be changed by other testers. [Aiosell PMS integration guide](https://support.aiosell.com/portal/en/kb/articles/aiosell-rest-api-documentation-property-management-system-to-channel-manager)

## Reservation webhook tester

Run the PMS on a staging URL the tester can reach over HTTPS. Configure separate inbound Basic Auth credentials on that server, then restart the app. Use the same pair in the tester. The shared Aiosell API credentials are for outbound sandbox calls.

```dotenv
AIOSELL_SANDBOX_WEBHOOK_USERNAME=
AIOSELL_SANDBOX_WEBHOOK_PASSWORD=
```

1. Open the [Aiosell Reservation Webhook Tester](https://apidocs.aiosell.com/webhooks?from=reservation-book) and enter `https://<staging-host>/api/integrations/aiosell/sandbox/reservations`.
2. Use `sandbox-pms` as the hotel code and a new test booking reference. Send **book**, then **modify** with the same hotel, channel and booking reference and a changed checkout date. Send **cancel** last with the same identifiers. Each accepted event returns HTTP `200` with `success: true`.
3. From `frontend/src`, point `.env.local` at the same development database as the test deployment and run `yarn aiosell:sandbox status` to see the latest action. Repeating a test event leaves one reservation record per reference. Use a different booking reference for a new lifecycle test.

The route stores only sandbox reservation logistics in a dedicated table. It strips guest contact information, free-text requests and payment-card data. It keeps a cancelled test booking cancelled if an older delivery arrives later. The sandbox records are separate from live reservations, availability and billing. [Aiosell reservation webhook contract](https://support.aiosell.com/portal/en/kb/articles/reservationpost)

## Trial property access after sandbox testing

After testing the pushes and reservation webhook, submit the Aiosell partner application for the Golden Sky Wave property. The trial dashboard login is separate from the PMS API credentials. Set the issued partner ID, hotel code and Basic Auth values on the PMS server and restart it. Keep credentials out of source control and chat. [Aiosell partner integration](https://aiosell.com/connect-to-aiosell/)

```dotenv
AIOSELL_PARTNER_ID=
AIOSELL_HOTEL_CODE=
AIOSELL_API_USERNAME=
AIOSELL_API_PASSWORD=
```

The PMS preview uses the property details endpoint and two read queries for [inventory](https://support.aiosell.com/portal/en/kb/articles/fetch-inventory-from-aiosell) and [rates](https://support.aiosell.com/portal/en/kb/articles/fetch-rates-from-aiosell). It can also display local inventory without Aiosell credentials. The push command uses the shared sandbox only.

## Before sending availability or rates

1. Capture current OTA availability, prices and restrictions so there is a baseline to compare when the channels are connected. Verify the property, currency, room type or dorm-bed pool, and every channel rate plan. [Aiosell channel connection guide](https://support.aiosell.com/portal/en/kb/articles/aiosell-channel-manager-integration-guide)
2. Import and reconcile existing OTA reservations first, including booking changes and cancellations. The local calendar may otherwise show units already sold on an OTA as free. Keep front-desk rates, direct discounts and OTA selling rates separate.
3. Validate the inventory and rate pushes in the shared sandbox and verify receipt in the Aiosell calendar. For a live cutover, verify approved dates and a room type on the OTA extranet before enabling broader publishing. [Aiosell PMS integration guide](https://support.aiosell.com/portal/en/kb/articles/aiosell-rest-api-documentation-property-management-system-to-channel-manager)
