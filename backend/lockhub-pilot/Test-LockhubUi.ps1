[CmdletBinding(DefaultParameterSetName = 'Inspect')]
param(
    [Parameter(Mandatory = $true)]
    [ValidateRange(1, 2147483647)]
    [int]$LockhubProcessId,

    [Parameter(Mandatory = $true, ParameterSetName = 'Probe')]
    [switch]$ProbeGuestField,

    [Parameter(ParameterSetName = 'Probe')]
    [ValidateRange(0, 30)]
    [int]$CoverDelaySeconds = 0
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes

$process = Get-Process -Id $LockhubProcessId
if ($process.SessionId -ne (Get-Process -Id $PID).SessionId) {
    throw 'Run this in the same Windows session as Lockhub.'
}

if ($ProbeGuestField) {
    Write-Host 'Within 8 seconds, click the empty Guest Name field in the Lockhub Guest Card dialog.'
    Start-Sleep -Seconds 8
    $field = [System.Windows.Automation.AutomationElement]::FocusedElement
    if (-not $field -or $field.Current.ProcessId -ne $LockhubProcessId -or
        $field.Current.ControlType -ne [System.Windows.Automation.ControlType]::Edit -or
        $field.Current.IsPassword -or -not $field.Current.IsEnabled) {
        throw 'Focus an enabled Lockhub text field in the selected process.'
    }

    $valuePattern = $null
    if (-not $field.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$valuePattern) -or
        $valuePattern.Current.IsReadOnly -or $valuePattern.Current.Value -ne '') {
        throw 'The field must be empty and support writing through UI Automation.'
    }

    if ($CoverDelaySeconds -gt 0) {
        Write-Host "Field selected. Cover or minimize Lockhub within $CoverDelaySeconds seconds."
        Start-Sleep -Seconds $CoverDelaySeconds
    }

    if ($valuePattern.Current.Value -ne '') {
        throw 'The field changed after selection. Start again with an empty test form.'
    }

    $testName = 'PMS UI Test'
    try {
        $valuePattern.SetValue($testName)
        if ($valuePattern.Current.Value -ne $testName) {
            throw 'Lockhub did not return the test text after the write.'
        }
    }
    finally {
        if ($valuePattern.Current.Value -eq $testName) {
            $valuePattern.SetValue('')
        }
    }

    if ($valuePattern.Current.Value -ne '') {
        throw 'The field is no longer empty. Close the test dialog or clear the test field manually.'
    }
    Write-Output 'PASS: Wrote, read back, and cleared the synthetic guest name.'
    return
}

$condition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $LockhubProcessId
)
$windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll(
    [System.Windows.Automation.TreeScope]::Children, $condition
)

if ($windows.Count -eq 0) {
    throw 'Windows UI Automation found no top-level windows for that process. Check the PID and window state.'
}

foreach ($window in $windows) {
    $state = 'Unavailable'
    $windowPattern = $null
    if ($window.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$windowPattern)) {
        $state = $windowPattern.Current.WindowVisualState
    }
    Write-Output ('Window {0} | State: {1} | Offscreen: {2}' -f
        $window.Current.NativeWindowHandle, $state, $window.Current.IsOffscreen)

    $controls = $window.FindAll(
        [System.Windows.Automation.TreeScope]::Descendants,
        [System.Windows.Automation.Automation]::ControlViewCondition
    )
    $controls | ForEach-Object {
        $patterns = $_.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }
        [pscustomobject]@{
            Type = $_.Current.ControlType.ProgrammaticName
            Enabled = $_.Current.IsEnabled
            Offscreen = $_.Current.IsOffscreen
            Patterns = $patterns -join ', '
        }
    } | Group-Object Type, Enabled, Offscreen, Patterns |
        Select-Object Count, Name | Format-Table -AutoSize | Out-String -Width 220 | Write-Output
}
