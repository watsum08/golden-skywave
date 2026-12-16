# Lockhub v8 UI automation pilot

Use the [reception test plan](Reception-Test-Plan.md) to run the encoder, card-return, and PMS receipt checks in one session.

Use this kit in the receptionist’s Windows session through TeamViewer. Keep Lockhub running with its normal registration and encoder. Choose an empty private room and open a fresh Guest Card dialog. Set out a spare test card for the optional hardware baseline.

## 1. Inspect the running app

Extract the ZIP. Open **Windows PowerShell** in the extracted folder. In Task Manager, right-click the running Lockhub app and choose **Go to details** to find its PID. Some builds run under a Java process.

```powershell
$lockhubPid = [int](Read-Host 'Lockhub PID')
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\Test-LockhubUi.ps1 -LockhubProcessId $lockhubPid
```

Run that with both the main window and the Guest Card dialog open. Repeat with the dialog covered by the PMS browser, then with Lockhub minimized if the dialog permits it. Record the result for each state. Look for Edit, Button, ComboBox and selection patterns. The script prints control types and patterns without reading their text or values. Offscreen status alone does not tell you whether another window covers a control. [Microsoft UI Automation properties](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-automation-element-propids)

## 2. Verify one field

Open a fresh Guest Card dialog for the empty room. Leave Guest Name blank. Run this command, click inside **Guest Name** within 15 seconds, and leave the caret there until the result appears. Use `-FocusDelaySeconds 25` if switching windows through TeamViewer takes longer.

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\Test-LockhubUi.ps1 -LockhubProcessId $lockhubPid -ProbeGuestField
```

The script writes `PMS UI Test`, reads it back and clears it. It never clicks Make. Keep other staff out of the test dialog while the probe runs. Confirm the field is blank afterwards. If an error interrupts the test, close the dialog without saving.

If the field probe stops, keep the `Focused PID … | Type … | Class … | Enabled …` line with the result. If Windows reports PowerShell or the browser, click inside the Lockhub input during the countdown and leave Lockhub in front. If the process is Lockhub's Java process with a different PID, confirm the Guest Card PID in Task Manager and rerun with that value. If the app is elevated, run the probe from an equally elevated PowerShell in the same Windows session. If Lockhub reports `ControlType.Pane` and `Class: Edit` without the Value pattern, the probe tries the native Windows Edit control. The diagnostic prints control metadata only. [Win32 Edit text read and write](https://learn.microsoft.com/en-us/windows/win32/winmsg/wm-settext)

Repeat with `-CoverDelaySeconds 8` appended to the same command. After the script confirms the field selection, bring the PMS browser to the front. Repeat separately with Lockhub minimized if the dialog permits it. Record whether the test passes, fails, or cannot be performed in each state.

If the native write fails, save the `Elevation` line and the numeric Win32 error. If Lockhub is elevated and the probe is not, run the probe from an administrator PowerShell in the same interactive session, with the same Lockhub PID. If both already have the same elevation, the error number helps distinguish an access denial from a timeout. Run the visible test before trying the hidden tests. [Windows message permissions](https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-sendmessagew)

## 3. Test a fully hidden Lockhub window with pywin32

If Python is missing, install the Windows version from Python.org before this optional test. From the folder containing the test kit, use a separate Python environment for pywin32. [Python for Windows](https://www.python.org/downloads/windows/) · [pywin32 package](https://pypi.org/project/pywin32/)

```powershell
py -3 -m venv .lockhub-test-venv
.\.lockhub-test-venv\Scripts\python.exe -m pip install pywin32
```

Have two PowerShell windows open in the test folder. In both, set `$lockhubPid` to the PID from step 1. Keep the Guest Card dialog open on the empty room and leave Guest Name blank. Run the visible inspection again and copy the decimal handles from the `Window ...` lines. Use the handles for the Lockhub main window and the Guest Card dialog if listed separately. The numbers below are examples.

### Discover controls after hiding

In the first terminal, run this command with the real handles.

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Test-LockhubHidden.py $lockhubPid 123456 234567 --seconds 35
```

Wait for **Selected Lockhub windows are hidden**, then use the second terminal to run the inspection from step 1. This checks whether a new automation process can discover the dialog and its controls while hidden. Record whether the expected controls remain available. The Python script uses `SW_HIDE` and restores the selected windows after the timer or on `Ctrl+C`. Keep that terminal open until restoration completes. [Win32 ShowWindow](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-showwindow)

### Read and write a field after hiding

1. Restore both Lockhub windows and confirm Guest Name is still blank. In the first terminal run the same Python command, adding `--delay 15`.
2. In the second terminal promptly run the command below, then click **Guest Name** within eight seconds. The probe selects the field before the hide timer, waits, and then tries the write while the windows are hidden.

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\Test-LockhubUi.ps1 -LockhubProcessId $lockhubPid -ProbeGuestField -FocusDelaySeconds 8 -CoverDelaySeconds 16
   ```

3. Verify the hide message appeared before the probe result. After restoration, confirm Guest Name is blank. Record both the discovery result and the field result. A field write from a previously discovered control can pass even if fresh discovery fails. That would still limit fully hidden operation.

## 4. Prepare a test Guest Card form

This separate pywin32 probe opens a selected room's Guest Card dialog, reads the room back from a read-only field, and writes into the single blank editable field. The name stays visible for review. Use administrator PowerShell if Lockhub is elevated. Remove any card from the encoder and choose an empty private room. Close existing Guest Card dialogs before starting from the room grid.

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py $lockhubPid 202 --guest-name "PMS UI Test"
```

Replace `202` with the empty test room. Bring the Lockhub room grid to the foreground within 15 seconds. The probe first tries an exact Windows label match for the room tile. If the grid does not expose a unique label, repeat with `--point-at-room`. During the countdown, bring Lockhub forward and rest the pointer on that room tile without clicking. The helper double-clicks at that point and still verifies the room before filling the dialog. The probe recognizes the form by its Windows controls, including builds with a blank caption. It accepts a room display like `GoldenSkyWave-202` and locates the guest-name input using the **Guest Name** label or adjacent **Connect Groups** button. Use `--dialog-title "Exact caption"` only if you want to require a specific caption.

If you want to test the form independently, open the test room’s Guest Card dialog yourself and add `--open-dialog`. If the probe cannot verify the requested room or identify one blank writable text input, it stops before entering the name. After a pass, inspect the on-screen room and guest name. Close the dialog when finished. Only the separate manual test below uses **Make**.

### Test room selection with the PMS in front

Close the Guest Card dialog. With the Lockhub room grid open, run the Windows inspection from step 1 and copy the current main window handle. Put the PMS browser in front and leave Lockhub open behind it. Replace `123456` below with the observed room-grid handle.

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py $lockhubPid 202 --guest-name "PMS UI Test" --background-window 123456
```

The background probe looks for one native child control labelled with the exact room number, then sends the double-click sequence directly to that control. It leaves the pointer where it is. If Lockhub draws the room grid without exposing individual room labels, the probe stops before sending a click. If the dialog opens, the probe reports whether the foreground changed and verifies the room before entering the test name. Keep the encoder empty for this test.

If the label lookup fails, try the captured-tile test. Close the Guest Card dialog, choose an empty private room, and run:

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py $lockhubPid 202 --guest-name "PMS UI Test" --capture-background-tile
```

Bring Lockhub forward and hover over that room until the script prints **Tile captured**. Bring the PMS browser in front within the next 15 seconds. Leave the Lockhub window open at the same size and position. The probe sends the double-click to the Windows control captured under the pointer. It checks that the control and layout are still the same, then verifies the room in the resulting dialog before writing. Record whether the dialog opened and whether Lockhub took the foreground. This captures one tile per test run.

### Save a room mapping and test a Lockhub restart

Repeat the captured-tile test with `--save-room-map`. The script saves the mapping only after Lockhub opens the matching room and the guest name reads back correctly.

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py auto 202 --capture-background-tile --save-room-map .\lockhub-room-test.json
```

Close the test dialog, run the saved-map command below, and bring the PMS browser in front during the countdown. There is no hover step. Afterwards, at a quiet time with the receptionist’s agreement, close and reopen Lockhub. Log back in, restore the same room grid and window size, and repeat the saved-map command. Bring the PMS browser in front again.

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py auto 202 --room-map .\lockhub-room-test.json
```

Record whether the name is entered after the restart and whether the PMS stays in front. The map stores the executable path and grid geometry, so the helper can match one running Lockhub window without relying on a fixed process ID. If you saved the map before automatic detection was added, capture the room once more. You can still pass a numeric PID for troubleshooting. Changing layouts may require another capture. The helper checks the room number displayed in the dialog before entering a name. Keep the encoder empty throughout.

### Map all 30 rooms on the local test copy

Use this in the test copy with all 30 rooms visible on the **All** tab and the location and room-state filters both set to **All**. Keep PowerShell beside Lockhub so you can read the prompts. Leave the encoder empty and close any Guest Card dialog before starting. The positional argument `202` is a placeholder for this calibration command.

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py auto 202 --calibrate-hotel-grid .\lockhub-local-grid.json
```

Hover near the **center** of each prompted tile in order: **201, 210, 401, 410**. Keep the pointer there until the corresponding **Captured** line appears. Leave the grid in the same size and position. After the fourth capture, bring the PMS browser forward as prompted. The probe opens and reads back each corner room, then closes those test dialogs. It saves the 30 positions only after the four corner checks pass.

Pick another empty room and use the normal saved map command:

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py auto 305 --room-map .\lockhub-local-grid.json
```

Close the test dialog between runs. Try another floor, for example `407` in place of `305`. Each run checks the room shown by Lockhub before filling Guest Name. Room numbers come from the three-by-ten layout. Room categories and availability remain the PMS's responsibility. The local map belongs to this PC and layout. Calibrate separately at reception before relying on it there.

### Map individual rooms without relying on grid spacing

Keep Lockhub visible next to administrator PowerShell, start with a closed Guest Card dialog and an empty encoder, then give the probe a comma-separated list of test rooms:

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py auto "202,305,407" --map-individual-rooms .\lockhub-local-grid.json
```

Hover on each prompted tile until the script reports it saved that room. The probe opens the dialog, reads the actual room number, closes the verified test dialog, and saves that room before prompting for the next. It leaves Guest Name and the encoder untouched during mapping. If a wrong tile opens, close that dialog manually and resume with the remaining rooms. The existing room map retains its earlier verified entries.

### Map by floor when the All grid scrolls

Use the Location list on the left to select `GoldenSkyWave-2`, `GoldenSkyWave-3`, or `GoldenSkyWave-4` before each batch. Keep the room-type tab and room-state filter on **All**. The helper reads the selected Location by its full label, even when the column cuts off the displayed text. Use the same window size for all batches and keep each floor at the top of its grid. Install `pywinauto==0.6.9` in the test environment if you haven't already.

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py auto "201,202,203,204,205,206,207,208,209,210" --map-individual-rooms .\lockhub-floor-map.json --floor-aware
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py auto "301,302,303,304,305,306,307,308,309,310" --map-individual-rooms .\lockhub-floor-map.json --floor-aware
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py auto "401,402,404,405,406,407,409,410" --map-individual-rooms .\lockhub-floor-map.json --floor-aware
```

Run one line at a time after selecting its floor. Rooms 403 and 408 are storage in the PMS and are omitted. Each room is saved only after opening and verifying its number. To test switching floors, select floor 2 in Lockhub, close the Guest Card dialog, then run:

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py auto 409 --room-map .\lockhub-floor-map.json
```

The helper selects `GoldenSkyWave-4` in the Location list before finding the saved tile. It verifies the resulting room and leaves the test name in the form. Keep the encoder empty and close the dialog after the test.

### Start Lockhub from the helper

Once a room has a verified map, pass the path to the existing Lockhub Windows shortcut or executable. It may launch a separate Java process. The helper identifies the owner of the matched room grid after startup.

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py auto 202 --room-map .\lockhub-room-test.json --launch-path 'C:\Program Files\8\LockHub.exe'
```

Use the executable or shortcut path from that PC. If the map has no saved executable, leave Lockhub open and recapture the room using the current helper before trying automatic launch again. Sign in manually if Lockhub prompts, and restore the saved room-grid layout if needed. The helper waits up to 90 seconds by default. When it prompts you to bring the PMS forward, switch to the browser for the rest of the test. Repeat once with Lockhub already running and confirm it reuses it. Room tile capture remains a one-time setup for each saved room.

### Try the saved-room action while Lockhub is hidden

Close any Guest Card dialog, leave the room grid restored, and keep the encoder empty. Add `--hide-test` to the saved-room command:

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py auto 202 --room-map .\lockhub-room-test.json --hide-test
```

Bring the PMS browser forward when prompted. The helper resolves the saved tile while the grid is still visible, hides Lockhub using pywin32, and attempts the room click on the captured control. It reports whether the new Guest Card dialog appeared visible or hidden. If it can identify the dialog, it hides the form, checks the displayed room, and writes the test guest name. The test restores the Lockhub windows afterwards for review. An optional `--launch-path` works with this test too. Sign in before switching to the PMS if prompted.

This test checks opening the room and typing after hiding a known grid. The fresh-discovery test in step 3 starts with Lockhub already hidden and answers a different question.

After a successful write, Lockhub is restored immediately by default. Add `--hide-seconds 60` only when you want a longer observation window. Press `Ctrl+C` to end that observation window early.

To hide Lockhub as soon as the saved grid appears after sign-in, use `--hide-on-login` with `--launch-path` and the map for the window size Lockhub opens at:

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py auto 202 --room-map .\lockhub-room-test.json --launch-path "C:\Program Files\8\LockHub.exe" --hide-on-login
```

The login stays manual. The helper waits for the matching room grid, then hides Lockhub without the browser-switch countdown. After the test it restores the windows for inspection. Use `--diagnose-grid` separately if the window opens at a different size.

### Test automatic sign-in on the local PC

Store the login once using the same Windows user who runs the helper. The password prompt is hidden. The helper stores the credential in Windows Credential Manager on that PC.

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py --store-login
```

Close the local test copy of Lockhub, use the map matching its startup window size, and run:

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py auto 202 --room-map .\lockhub-room-test.json --launch-path "C:\Program Files\8\LockHub.exe" --auto-login --dismiss-no-encoder --hide-on-login
```

The helper submits only once after recognizing the Lockhub login dialog. It requires **Login in and Change Password** to be unchecked. The encoder warning option is for the disconnected development PC. If Lockhub does not accept the saved credentials, verify them manually before retrying. To replace the stored credentials, run `--store-login` again using the same Windows account.

To test hiding Lockhub during startup, close the local test instance first. Replace `--hide-on-login` with `--hide-before-login`:

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py auto 202 --room-map .\lockhub-room-test.json --launch-path "C:\Program Files\8\LockHub.exe" --auto-login --dismiss-no-encoder --hide-before-login
```

Windows has to create a window before pywin32 can hide it, so a window may flash briefly. The helper tries to submit the recognized login while hidden, then verifies the mapped room and fills Guest Name. It restores Lockhub immediately after the write by default, or after an error so you can review the state. If this Lockhub build ignores sign-in while hidden, use the verified visible sign-in with `--hide-on-login` instead.

For the normal local visual test, use the preset below with a floor-aware map and any mapped test room:

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py auto 409 --room-map .\lockhub-verified-local-floor-map.json --local-visual-test
```

The preset uses `C:\Program Files\8\LockHub.exe` unless you supply `--launch-path`. It opens Lockhub if needed, hides it at startup, signs in with the stored test login if prompted, acknowledges the recognized missing-encoder warning only if it appears, selects the saved floor and room, and writes the guest name after verifying the room. The windows stay hidden for five seconds after the successful read-back and then reappear. Leave the encoder empty. Close any open Guest Card dialog before running the test. Use this preset on the development PC, where the missing-encoder warning is expected.

During hidden tests, the helper moves the Lockhub main window to the bottom right of its monitor without resizing it. Dialogs positioned relative to the main window can appear closer to that corner. Windows may still briefly display the first startup window or a dialog that Lockhub positions independently. The helper centers the windows it restores for review. Use a normal-size Lockhub window with the dimensions saved in the room map.

On a test PC with no encoder, sign in and dismiss **Card encoder no connection** (or **No encoder connected** on other builds) if it appears. The helper waits for an enabled room grid before hiding it. For the local UI-only test, you can add `--dismiss-no-encoder` to acknowledge that warning automatically when Lockhub exposes it as a Windows dialog with a single **OK** button. If the alert remains, click **OK** manually. Leave this option off at reception so staff see encoder failures.

With the encoder connected and no startup warning, the helper continues as soon as the matching grid is ready. At reception, a recognized encoder-disconnected warning makes the helper stop with `ENCODER_DISCONNECTED` and exit code 3. Leave the warning visible, reconnect the encoder, then clear the warning in Lockhub and retry the card operation. If the warning appeared during a hidden test, the helper restores the windows. The probe does not check the hardware directly, so an unplug that Lockhub has yet to report may only be detected when a card operation reaches the encoder.

## 5. Set and read back a test expiry

Install the optional date-picker helper in the same Python test environment:

```powershell
.\.lockhub-test-venv\Scripts\python.exe -m pip install pywinauto==0.6.9
```

With the encoder empty, close the Guest Card dialog and run the saved-room test with a future Cebu date and time. Replace the example date as needed. Bring the PMS forward when prompted.

```powershell
.\.lockhub-test-venv\Scripts\python.exe .\Prepare-LockhubGuestCard.py auto 202 --room-map .\lockhub-local-grid.json --expiry "2026-12-20T12:00"
```

Use your actual map filename. Expect one pass line for the exact date and time, and a second for the room and guest name. Open Lockhub and confirm **End Date**, the time, the room, and the test name match the requested values. Close the dialog afterwards. This tests the standard Windows date/time controls in the form. It leaves **Make** untouched, so a readable picker value still needs a separate spare-card test before it can be treated as the encoded expiry. [Windows date and time picker controls](https://learn.microsoft.com/en-us/windows/win32/controls/date-and-time-picker-control-reference)

## 6. Establish the hardware baseline

If reception can spare the encoder briefly, have staff manually issue a short-lived card from Lockhub for the designated empty room. Verify the room and expiration shown in Lockhub before issuing. Confirm the card works on that room’s door and that Lockhub records the issuance. This step is separate from the Windows probe.

## 7. Issue a spare card with the pilot

Use the reception PC map and a room set aside for the test. Lockhub may show **Vacant Clean**, **Vacant Dirty**, or **Occupied** after the first test card. Close any open Guest Card dialog, connect the encoder, and put the spare card on it before running the issuance command. Set the expiry about 30 minutes ahead in Cebu time. For a second card in the same test room, use a different spare card and the same expiry.

```powershell
$py = '.\.lockhub-test-venv\Scripts\python.exe'
$room = Read-Host 'Mapped test room'
$expiry = [DateTime]::UtcNow.AddHours(8).AddMinutes(30).ToString("yyyy-MM-dd'T'HH:mm")
& $py .\Prepare-LockhubGuestCard.py auto $room --room-map .\lockhub-reception-map.json --expiry $expiry --issue-test-card
```

The issuance command opens the mapped form immediately. The helper verifies the room, name and expiry, clears **Substitute**, presses **Make**, and acknowledges the recognized success popup. Leave the card on the encoder while the pilot waits for the result. After an explicit **Encoder failed!**, the helper acknowledges the dialog and rechecks the form before retrying, up to three total attempts.

The helper temporarily turns off QuickEdit in legacy PowerShell consoles so clicking in the terminal is less likely to pause output. If an earlier run is paused with text selected, press **Esc** to clear the selection. After any interrupted Make request, check Lockhub's issuance history before attempting another write. [Windows console modes](https://learn.microsoft.com/en-us/windows/console/setconsolemode)

- **CARD_ISSUED** means the pilot recognized **Operation success**. Check Lockhub's issuance history, try the spare card at the test door, then recycle it.
- **ENCODER_FAILED** means Lockhub reported a failure and the helper stopped. Check the encoder connection and how the spare card sits on it.
- **ENCODER_DISCONNECTED** means Lockhub explicitly reported no encoder connection. The helper stops immediately so staff can reconnect it.
- **CARD_ISSUE_UNKNOWN** means the pilot couldn't confirm the result. Review Lockhub's issuance history before trying again.

### Recycle the test card after ten seconds

Add `--recycle-after-test` to the issuance command and leave the same spare card on the encoder for the entire run. Ten seconds after a successful write, the helper reads the card in **Query/Recycle Card**, verifies the test holder and room, selects **Recycle**, and answers **Yes**. If Lockhub reports **Write server failure**, the helper acknowledges it, rechecks the form and tries again up to three total attempts. After **Operation success**, it logs `CARD_RECYCLED`, dismisses the popup, and closes the recycle form to return to the room grid. If the helper reports `CARD_RECYCLE_INCOMPLETE`, inspect the open Lockhub window and query the spare card before retrying.

## Acceptance criteria for the PMS integration

The kit tests form preparation and spare-card issuance from the command line. The live PMS-to-helper connection still needs an authenticated local helper and guest-card requests from authorized PMS staff. Each test below should use a test stay and a spare card.

| Scenario | Expected result |
| --- | --- |
| Check-in completed | PMS offers **Issue guest card** for the saved stay. Verify that the helper reads back the selected room and expiry before any card is issued. |
| Lockhub covered or minimized | PMS remains in front during issuance if the tested Lockhub build supports it. |
| Lockhub closed, encoder disconnected, or card missing | PMS shows an actionable error. The saved stay remains valid. |
| Issuance times out or an unexpected dialog appears | PMS reports the result as unknown. Check Lockhub history before attempting issuance again. |
| Guest card issued | PMS audit shows card number, holder, staff member, stay, room, expiry, time and result. The card opens the designated test door and expires at the expected time. |
| Additional dorm card | Issue with **Substitute** unchecked. Both test cards open the dorm door after using the newer card. |
| Supervisor uses Lockhub manually | The helper pauses while the supervisor uses Lockhub, then returns control to the PMS workflow. |

For day-to-day use, start with Lockhub behind the PMS or minimized, whichever passes the pilot. Fully hiding the window can remove its controls from Windows UI Automation, so test that separately before relying on it. A supervisor fallback is a workflow control. If you also need to prevent switching to Lockhub with Alt+Tab, that requires Windows session or application access controls in addition to the helper.
