using System.Runtime.InteropServices;

internal sealed class PilotException(string message) : Exception(message);

internal sealed class LockhubSdk : IDisposable
{
    private const string LibraryName = "libInterfaceMF308V3.dll";
    private const uint SearchDllLoadDirectory = 0x00000100;
    private const uint SearchSystem32 = 0x00000800;
    private nint module;
    private nint driver;

    public LockhubSdk(string directory)
    {
        var file = Path.GetFullPath(Path.Combine(directory, LibraryName));
        if (!File.Exists(file)) throw new PilotException($"{LibraryName} was not found. Select the SDK’s dll/x64 or dll/x86 directory.");

        module = LoadLibraryEx(file, 0, SearchDllLoadDirectory | SearchSystem32);
        if (module == 0)
        {
            var code = Marshal.GetLastPInvokeError();
            var detail = code switch
            {
                126 => "Keep the vendor DLL dependencies beside the SDK DLL.",
                193 => $"Use the SDK DLL that matches this {RuntimeInformation.ProcessArchitecture} process.",
                _ => "Check the SDK package and Windows permissions.",
            };
            throw new PilotException($"Windows could not load the SDK (error {code}). {detail}");
        }

        try
        {
            foreach (var name in new[] { "DriverCreate", "DriverRefDeallocate", "GetLastErrno", "ReadCardInfo", "CreateGuestCard" })
                if (!NativeLibrary.TryGetExport(module, name, out _)) throw new PilotException($"The SDK is missing the {name} export.");
        }
        catch
        {
            Dispose();
            throw;
        }
    }

    public void Initialize(string pin, string registrationCode, string port, uint sector)
    {
        var create = EntryPoint<CreateDriver>("DriverCreate");
        driver = create(pin, registrationCode, port, sector);
        if (driver == 0) throw new PilotException($"The SDK could not initialize the driver (SDK error {LastError()}). Check the encoder and its Lockhub settings.");
    }

    public bool ReadCard()
    {
        var read = EntryPoint<ReadCardInfo>("ReadCardInfo");
        var card = new CardInfo();
        if (read(driver, ref card) < 0) throw new PilotException($"Card read failed (SDK error {LastError()}). Check that the encoder is connected and a test card is on it.");
        return card.CardType == 1; // Guest card type used in the vendor example.
    }

    private int LastError() => EntryPoint<GetLastErrno>("GetLastErrno")();

    private T EntryPoint<T>(string name) where T : Delegate =>
        Marshal.GetDelegateForFunctionPointer<T>(NativeLibrary.GetExport(module, name));

    public void Dispose()
    {
        if (module == 0) return;
        try
        {
            if (driver != 0) EntryPoint<ReleaseDriver>("DriverRefDeallocate")(driver);
        }
        finally
        {
            driver = 0;
            NativeLibrary.Free(module);
            module = 0;
        }
    }

    [DllImport("kernel32.dll", EntryPoint = "LoadLibraryExW", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    private static extern nint LoadLibraryEx(string file, nint reserved, uint flags);

    [UnmanagedFunctionPointer(CallingConvention.Winapi, CharSet = CharSet.Ansi)]
    private delegate nint CreateDriver(string pin, string registrationCode, string port, uint flags);

    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    private delegate void ReleaseDriver(nint driver);

    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    private delegate int GetLastErrno();

    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    private delegate int ReadCardInfo(nint driver, ref CardInfo card);

    // Field order and 32-bit widths come from the SDK's invokeinterface.h.
    [StructLayout(LayoutKind.Sequential)]
    private struct CardInfo
    {
        public int CardType;
        public int BeginYear;
        public int BeginMonth;
        public int BeginDay;
        public int BeginHour;
        public int BeginMinute;
        public int BeginNum;
        public int BuildingId;
        public int FloorId;
        public int RoomId;
        public int IsReportLost;
        public int EndYear;
        public int EndMonth;
        public int EndDay;
        public int EndHour;
        public int EndMinute;
        public int Reserved1;
        public int Reserved2;
        public int Reserved3;
    }
}
