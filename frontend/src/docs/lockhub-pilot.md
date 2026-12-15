# Lockhub MF308V3 reception pilot

The reception PC only needs the portable Windows test kit. It contains `LockhubPilot.exe` and the vendor’s `sdk-x64` DLLs. .NET is bundled in the executable. The PMS source code, Yarn, database backups and `.env` files stay on your development machine or server. For a separate PMS browser check, open its usual deployed URL on the reception PC if one is available. `localhost` on your development PC is only available on that PC.

## 1. Prepare the reception PC

1. Pick a quiet time when reception can briefly close Lockhub. Keep the encoder plugged into its usual USB port.
2. Ask your colleague to have one spare guest card that already works on a known door. If needed, have her make a short-lived test card in Lockhub for an empty room and verify that it opens that door before the session. This is the only physical card task for the read test.
3. While connected through TeamViewer, transfer `LockhubPilot-Reception-x64.zip` and extract it on the reception PC. In File Explorer, open the extracted folder that contains `LockhubPilot.exe`, type `powershell` in the address bar and press Enter. Keep the same PowerShell window open for the test. [TeamViewer file transfer guide](https://www.teamviewer.com/en/global/support/knowledge-base/teamviewer-remote/remote-control/open-a-file-transfer-session/)

## 2. Check that the SDK loads

Run this in the PowerShell window on the **reception PC**:

```powershell
.\LockhubPilot.exe probe .\sdk-x64
```

The expected result is `MF308V3 SDK loaded on X64. Required exports are present.` You can run this step while Lockhub is open because `probe` only loads the DLL and checks its functions. It does not access the encoder.

## 3. Set the encoder details and open the driver

Confirm the encoder’s COM port in **Device Manager → Ports (COM & LPT)** and get the card sector, Lockhub information code and registration code from the hotel’s existing Lockhub setup or the SDK supplier. The pilot’s `LOCKHUB_SITE_PIN` variable takes the **Lockhub information code**, which the vendor SDK calls `pinCode`. Use the confirmed hotel values. Sample values from the SDK demo are for the vendor example.

Finish any keycard work in Lockhub and close the app before the next two tests. In the same PowerShell window, paste:

```powershell
$env:LOCKHUB_ENCODER_PORT = Read-Host 'Encoder COM port'
$env:LOCKHUB_ENCODER_SECTOR = Read-Host 'Confirmed MIFARE card sector'
$env:LOCKHUB_SITE_PIN = [System.Net.NetworkCredential]::new('', (Read-Host 'Lockhub information code' -AsSecureString)).Password
$env:LOCKHUB_REGISTRATION_CODE = [System.Net.NetworkCredential]::new('', (Read-Host 'Lockhub registration code' -AsSecureString)).Password
.\LockhubPilot.exe open .\sdk-x64
```

`The SDK returned a driver handle` means the driver initialized. The next step verifies communication with the encoder. If a required hotel value is unavailable, the `probe` result is still useful. Obtain the missing value before running `open` or `read`.

## 4. Read the card

Tell your colleague: “Please place the test keycard flat on the machine where you normally make keys. Leave it there until I say you can take it off.” Then run:

```powershell
.\LockhubPilot.exe read .\sdk-x64
```

`The SDK read a guest card` confirms that the SDK successfully read the card at the reception encoder. This pilot reports card type only. It does not display the lock address, write a card, erase a card, or change a door. If it reports that the card is not classified as a guest card, confirm that your colleague used the working guest card and repeat the read.

## 5. Finish and report the result

Ask your colleague to remove the test card. Close PowerShell to clear the session settings and reopen Lockhub so reception can resume issuing cards. Send the result of `probe`, `open`, and `read`, plus the exact SDK or Windows error number if one appears. Keep the hotel codes out of screenshots and messages.

| Result | What to check |
| --- | --- |
| Windows error `126` | Extract the entire kit and keep every DLL together inside `sdk-x64`. |
| Windows error `193` | Confirm the reception PC is running 64-bit Windows and the DLLs are the x64 set. |
| Missing `LOCKHUB_…` setting | Rerun the prompts in the same PowerShell window. |
| SDK error during `open` or `read` | Confirm Lockhub is closed, the encoder is plugged in, and the COM port and hotel settings match the supplier’s configuration. For `read`, leave a working guest card on the encoder. Record the numeric SDK error if it persists. |

The next milestone is a separate test build that can read a room address and issue a short-lived card for one designated test lock. Verify the card opens that door and expires as expected before using PMS issuance for live stays.

## Rebuild the pilot on the development PC

From `frontend/src`, run `yarn lock:pilot:publish`. The standalone 64-bit executable is at `backend/lockhub-pilot/bin/Release/net8.0/win-x64/publish/LockhubPilot.exe` relative to the project root. Keep the vendor’s five x64 DLLs together in `sdk-x64` next to the executable for the reception kit.
