# Lockhub v8 UI automation pilot

Use this kit in the receptionist’s Windows session through TeamViewer. Keep Lockhub running with its normal registration and encoder. Choose an empty private room and open a fresh Guest Card dialog. Set out a spare test card for the optional hardware baseline.

## 1. Inspect the running app

Extract the ZIP. Open **Windows PowerShell** in the extracted folder. In Task Manager, right-click the running Lockhub app and choose **Go to details** to find its PID. Some builds run under a Java process.

```powershell
$lockhubPid = [int](Read-Host 'Lockhub PID')
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\Test-LockhubUi.ps1 -LockhubProcessId $lockhubPid
```

Run that with both the main window and the Guest Card dialog open. Repeat with the dialog covered by the PMS browser, then with Lockhub minimized if the dialog permits it. Record the result for each state. Look for Edit, Button, ComboBox and selection patterns. The script prints control types and patterns without reading their text or values. Offscreen status alone does not tell you whether another window covers a control. [Microsoft UI Automation properties](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-automation-element-propids)

## 2. Verify one field

Open a fresh Guest Card dialog for the empty room. Leave Guest Name blank. Run this command and click **Guest Name** within eight seconds.

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\Test-LockhubUi.ps1 -LockhubProcessId $lockhubPid -ProbeGuestField
```

The script writes `PMS UI Test`, reads it back and clears it. It never clicks Make. Keep other staff out of the test dialog while the probe runs. Confirm the field is blank afterwards. If an error interrupts the test, close the dialog without saving.

Repeat with `-CoverDelaySeconds 8` appended to the same command. After the script confirms the field selection, bring the PMS browser to the front. Repeat separately with Lockhub minimized if the dialog permits it. Record whether the test passes, fails, or cannot be performed in each state.

## 3. Establish the hardware baseline

If reception can spare the encoder briefly, have staff manually issue a short-lived card from Lockhub for the designated empty room. Verify the room and expiration shown in Lockhub before issuing. Confirm the card works on that room’s door and that Lockhub records the issuance. This step is separate from the Windows probe.

## Acceptance criteria for the PMS integration

The kit tests UI access and one field write. The live PMS-to-helper connection comes after that result. It must use an authenticated local helper and accept guest-card requests from authorized PMS staff. Each test below should use a test stay and a spare card.

| Scenario | Expected result |
| --- | --- |
| Check-in completed | PMS offers **Issue guest card** for the saved stay. Verify that the helper reads back the selected room and expiry before any card is issued. |
| Lockhub covered or minimized | PMS remains in front during issuance if the tested Lockhub build supports it. |
| Lockhub closed, encoder disconnected, or card missing | PMS shows an actionable error. The saved stay remains valid. |
| Issuance times out or an unexpected dialog appears | PMS reports the result as unknown. Check Lockhub history before attempting issuance again. |
| Guest card issued | PMS audit shows staff, stay, room, time and result. The card opens the designated test door and expires at the expected time. |
| Additional dorm card | A previously issued test card still works. Verify the **Substitute** option and behavior before enabling dorm issuance. |
| Supervisor uses Lockhub manually | The helper pauses while the supervisor uses Lockhub, then returns control to the PMS workflow. |

For day-to-day use, start with Lockhub behind the PMS or minimized, whichever passes the pilot. Fully hiding the window can remove its controls from Windows UI Automation, so test that separately before relying on it. A supervisor fallback is a workflow control. If you also need to prevent switching to Lockhub with Alt+Tab, that requires Windows session or application access controls in addition to the helper.
