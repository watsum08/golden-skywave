# Reception PC test session

The hidden room selection and guest-name test passed for room 208. At reception, the visible pilot issued a spare card for room 306 with staff clearing Substitute and acknowledging the popup. The physical printer at `192.168.1.100:9100` printed the PMS sample. Use this session to verify the automated issuance steps and print a recorded PMS payment.

## Before the session

- Have an on-site person, two labeled spare cards, a mapped vacant private room, paper in the printer, and access to the Lockhub issuance history. Use fictional guest names and record time in Cebu.
- Use an empty dorm for the optional shared-door test. Confirm reception can keep the test rooms vacant until the cards are recycled.
- For the PMS tests, use the local `gsw_pms_pilot` database with the current migrations. Keep TeamViewer on Wi-Fi during the hardware tests.

## 1. Encode one spare card

Open Lockhub on the reception PC. Close any old Guest Card dialog and leave the encoder empty for the form-only check. Open PowerShell in the folder containing the helper. Use the same Windows account and elevation as the successful room test.

```powershell
Set-Location -LiteralPath 'C:\GSW-PMS\app\lockhub-test'
$py = '.\.lockhub-test-venv\Scripts\python.exe'
$room = Read-Host 'Mapped vacant private room'
$map = '.\lockhub-reception-map.json'

$expiry = [DateTime]::UtcNow.AddHours(8).AddMinutes(30).ToString("yyyy-MM-dd'T'HH:mm")
& $py .\Prepare-LockhubGuestCard.py auto $room --room-map $map --expiry $expiry
```

1. Follow the browser-switch prompt and then review the opened form. Verify the room, `PMS UI Test`, and the displayed expiry against the terminal. Close the form.
2. Put spare card **A** on the encoder and run the command below. The helper clears **Substitute**, verifies the form, presses **Make**, and dismisses the verified success popup. Leave the card on the encoder until the result appears.

   ```powershell
   $expiry = [DateTime]::UtcNow.AddHours(8).AddMinutes(30).ToString("yyyy-MM-dd'T'HH:mm")
   & $py .\Prepare-LockhubGuestCard.py auto $room --room-map $map --expiry $expiry --issue-test-card
   ```

3. For `CARD_ISSUED`, check for one issuance entry for the test guest and verify the card opens that room's door. Note the end date and time recorded by Lockhub. If the test card can stay out of use until expiry, try it again after expiry and then recycle it.
4. If **Encoder failed!** appears naturally, record whether the helper acknowledges it and retries up to three total attempts. If it succeeds on the first try, mark the physical retry as untested. If the helper reports `CARD_ISSUE_UNKNOWN`, inspect the popup and issuance history before anyone attempts another write.

For a separate issue-and-recycle run, add `--recycle-after-test` and leave the spare on the encoder. The helper uses a unique test holder, waits ten seconds after successful issuance, verifies the holder and room in **Query/Recycle Card**, then recycles it. After `CARD_RECYCLED`, query the spare again to verify it is blank.

## 2. Manual card workflow findings

| Test | Reception result and PMS workflow |
| --- | --- |
| Return and recycle | Confirmed at reception. Put the card on the encoder and open **Query/Recycle Card**. Lockhub shows the recycle form when it reads the card. Select **Recycle** and wait for **Operation success**. The card becomes blank, stops opening the door, and the room changes to **Vacant Dirty**. Staff currently set **Vacant Clean** in Lockhub after the cleaning crew reports back. |
| Move rooms | Confirmed at reception. Recycle the old card, then issue the same blank card for the destination room. The old room changes to **Vacant Dirty** and the destination changes to **Occupied**. |
| Lost card | Staff can use **Check Out (Without Card)** from the Guest Card form with an empty encoder. The PMS workflow records the loss and fee. If the guest stays, issue a replacement for the same stay and expiry with **Substitute** unchecked. The original card keeps its existing expiry. |
| Additional room or dorm card | Reception confirmed that Lockhub can make a second card for an occupied double room. Repeat with the pilot and two distinct spares, then test a dorm set aside for the test. Verify that both cards still open the door after B is used. |

Reception confirmed that Lockhub can issue for **Vacant Dirty** and changes the room to **Occupied**. The pilot accepts either vacant state and **Occupied** for additional cards. Lockhub applies the room's configured card limit. At reception that is two for double rooms and up to nine for dorms. The PMS decides whether a room is ready for the next guest.

The PMS card audit should record the card number read from Lockhub or the encoder, the holder, room number, expiry, staff member and outcome, and link a replacement to the reported lost card and stay. The spare-card pilot checks the form and Lockhub's result. Capture the card number from the test card's Lockhub record or the **Query/Recycle Card** screen so the integration can use the correct identifier.

## 3. Run one complete PMS stay and print its receipt

Use the [local PMS setup guide](../docs/reception-local.md) from the full pilot bundle if the app and PostgreSQL still need to be installed. Configure `PMS_THERMAL_PRINTER_HOST=192.168.1.100` and `PMS_THERMAL_PRINTER_PORT=9100` in the local PMS environment before starting it.

1. Open a cashier shift in the pilot and reserve an empty private room for a fictional guest. Check in and pay the room charge. Open Stay Details and record the **₱1,000** cash keycard deposit.
2. Use **Report lost keycard** to post the **₱300** fee. Apply the held deposit to the fee. Verify that the fee is paid and **₱700** is refundable.
3. Use **Print to thermal** on the fee receipt. Verify the printout shows the correct item, total, and receipt number. Reprint once and confirm the receipt number stays the same and only one payment appears.
4. Return **₱700**, complete checkout, and check that the room enters housekeeping. Verify the activity log identifies the staff member and the drawer records only **₱300 net cash** from the deposit activity, plus any cash actually collected for the room.
5. If time permits, repeat the deposit step for a test dorm stay with two guests. Verify **₱500** is recorded separately for each and applying one guest's lost-card fee leaves the other guest's deposit intact.

## Record the results

Record the room, Cebu time, terminal result, popup wording if it differs from the guide, whether the card opened the door, and whether the printout matched the PMS receipt. Keep screenshots to the synthetic records.

After the private-room issuance and recycle tests pass, test the Make-and-result flow while Lockhub stays hidden. The following milestone is connecting **Issue guest card** in Stay Details to the local helper, using the active stay's room and expiry and recording the encoder result in the PMS.
