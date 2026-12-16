[CmdletBinding(DefaultParameterSetName = 'Inspect')]
param(
    [Parameter(Mandatory = $true)]
    [ValidateRange(1, 2147483647)]
    [int]$LockhubProcessId,

    [Parameter(Mandatory = $true, ParameterSetName = 'Probe')]
    [switch]$ProbeGuestField,

    [Parameter(ParameterSetName = 'Probe')]
    [ValidateRange(3, 60)]
    [int]$FocusDelaySeconds = 15,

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
    Write-Host "Within $FocusDelaySeconds seconds, click inside the empty Guest Name input and leave the caret there."
    Start-Sleep -Seconds $FocusDelaySeconds
    $field = [System.Windows.Automation.AutomationElement]::FocusedElement
    if (-not $field) {
        throw 'Windows UI Automation reported no focused control. Click inside Guest Name and keep Lockhub in front until the countdown ends.'
    }
    $focused = $field.Current
    $focusedProcess = Get-Process -Id $focused.ProcessId -ErrorAction SilentlyContinue
    Write-Host ('Focused PID {0} ({1}) | Type: {2} | Class: {3} | Enabled: {4}' -f
        $focused.ProcessId, $focusedProcess.ProcessName, $focused.ControlType.ProgrammaticName,
        $focused.ClassName, $focused.IsEnabled)
    if ($focused.ProcessId -ne $LockhubProcessId) {
        throw "The focused control is outside PID $LockhubProcessId ($($process.ProcessName)). If it is the Guest Card field, inspect its process in Task Manager and use that PID."
    }
    if ($focused.IsPassword -or -not $focused.IsEnabled) {
        throw 'The focused control is protected or disabled. Use the blank Guest Name field in a new Guest Card dialog.'
    }
    if ($focused.ControlType -ne [System.Windows.Automation.ControlType]::Edit -and $focused.ClassName -ne 'Edit') {
        throw 'Lockhub did not expose the focused control as a text input. Tab into Guest Name and try again. If the reported type remains the same, save the diagnostic line.'
    }

    $valuePattern = $null
    if ($field.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$valuePattern)) {
        if ($valuePattern.Current.IsReadOnly) {
            throw 'The focused input is read-only. Start again with the blank Guest Name field.'
        }
        Write-Host 'Using UI Automation Value.'
        $readText = { $valuePattern.Current.Value }
        $writeText = { param([string]$text) $valuePattern.SetValue($text) }
    } elseif ($focused.ClassName -eq 'Edit') {
        Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class LockhubNativeEdit
{
    const int StyleIndex = -16;
    const int PasswordStyle = 0x20, ReadOnlyStyle = 0x800;
    const uint GetText = 0x000D, SetText = 0x000C, AbortIfHung = 0x0002, ErrorOnExit = 0x0020;
    const uint QueryLimitedProcess = 0x1000, QueryToken = 0x0008;
    const int TokenElevation = 20;

    [StructLayout(LayoutKind.Sequential)]
    struct GuiThreadInfo
    {
        public int Size, Flags;
        public IntPtr Active, Focus, Capture, MenuOwner, MoveSize, Caret;
        public int Left, Top, Right, Bottom;
    }

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool GetGUIThreadInfo(uint thread, ref GuiThreadInfo info);
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetClassName(IntPtr window, StringBuilder name, int size);
    [DllImport("user32.dll")]
    static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongW")]
    static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr ReadMessage(IntPtr window, uint message, IntPtr capacity, StringBuilder text, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr WriteMessage(IntPtr window, uint message, IntPtr unused, string text, uint flags, uint timeout, out IntPtr result);
    [DllImport("kernel32.dll")]
    static extern IntPtr OpenProcess(uint access, bool inherit, int processId);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);
    [DllImport("advapi32.dll")]
    static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll")]
    static extern bool GetTokenInformation(IntPtr token, int informationClass, out int elevated, int length, out int returned);

    public static string Elevation(int processId)
    {
        IntPtr process = OpenProcess(QueryLimitedProcess, false, processId);
        if (process == IntPtr.Zero)
            return "Unknown";
        try {
            IntPtr token;
            if (!OpenProcessToken(process, QueryToken, out token))
                return "Unknown";
            try {
                int elevated, returned;
                if (!GetTokenInformation(token, TokenElevation, out elevated, sizeof(int), out returned))
                    return "Unknown";
                return elevated != 0 ? "Yes" : "No";
            } finally {
                CloseHandle(token);
            }
        } finally {
            CloseHandle(process);
        }
    }

    static Win32Exception MessageFailure(string operation, int code)
    {
        return new Win32Exception(code, String.Format(
            "Native {0} did not complete (Win32 error {1}: {2}).", operation, code, new Win32Exception(code).Message));
    }

    public static IntPtr FocusedEdit(int process)
    {
        var info = new GuiThreadInfo { Size = Marshal.SizeOf(typeof(GuiThreadInfo)) };
        if (!GetGUIThreadInfo(0, ref info))
            throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not identify the focused native Windows control.");
        Validate(info.Focus, process);
        return info.Focus;
    }

    static void Validate(IntPtr window, int process)
    {
        uint owner;
        var name = new StringBuilder(64);
        if (window == IntPtr.Zero || GetWindowThreadProcessId(window, out owner) == 0 ||
            owner != process || GetClassName(window, name, name.Capacity) == 0 || name.ToString() != "Edit" ||
            !IsWindowEnabled(window) || (GetWindowLong(window, StyleIndex) & (PasswordStyle | ReadOnlyStyle)) != 0)
            throw new InvalidOperationException("Windows did not find an enabled, editable native Edit control in the selected Lockhub process.");
    }

    public static string Read(IntPtr window, int process)
    {
        Validate(window, process);
        var text = new StringBuilder(256);
        IntPtr result;
        if (ReadMessage(window, GetText, new IntPtr(text.Capacity), text, AbortIfHung | ErrorOnExit, 2000, out result) == IntPtr.Zero)
            throw MessageFailure("text read", Marshal.GetLastWin32Error());
        return text.ToString();
    }

    public static void Write(IntPtr window, int process, string text)
    {
        Validate(window, process);
        IntPtr result;
        if (WriteMessage(window, SetText, IntPtr.Zero, text, AbortIfHung | ErrorOnExit, 2000, out result) == IntPtr.Zero)
            throw MessageFailure("text write", Marshal.GetLastWin32Error());
        if (result == IntPtr.Zero)
            throw new InvalidOperationException("The native Edit control rejected the text.");
    }
}
'@
        $nativeEdit = [LockhubNativeEdit]::FocusedEdit($LockhubProcessId)
        Write-Host 'Using the native Windows Edit control.'
        Write-Host ("Elevation | Lockhub: {0} | Probe: {1}" -f
            [LockhubNativeEdit]::Elevation($LockhubProcessId), [LockhubNativeEdit]::Elevation($PID))
        $readText = { [LockhubNativeEdit]::Read($nativeEdit, $LockhubProcessId) }
        $writeText = { param([string]$text) [LockhubNativeEdit]::Write($nativeEdit, $LockhubProcessId, $text) }
    } else {
        throw 'The focused input has neither a UI Automation Value pattern nor a native Edit control.'
    }
    if ((& $readText) -ne '') {
        throw 'The focused input contains text. Start again with the blank Guest Name field.'
    }

    if ($CoverDelaySeconds -gt 0) {
        Write-Host "Field selected. Cover or minimize Lockhub within $CoverDelaySeconds seconds."
        Start-Sleep -Seconds $CoverDelaySeconds
    }

    if ((& $readText) -ne '') {
        throw 'The field changed after selection. Start again with an empty test form.'
    }

    $testName = 'PMS UI Test'
    try {
        & $writeText $testName
        if ((& $readText) -ne $testName) {
            throw 'Lockhub did not return the test text after the write.'
        }
    }
    finally {
        if ((& $readText) -eq $testName) {
            & $writeText ''
        }
    }

    if ((& $readText) -ne '') {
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
