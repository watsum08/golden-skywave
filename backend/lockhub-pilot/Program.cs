using System.Globalization;
using System.Runtime.InteropServices;

const string usage = "Usage: yarn lock:pilot probe|open|read <SDK DLL directory>";

if (args.Length == 1 && args[0] is "--help" or "-h")
{
    Console.WriteLine(usage);
    return 0;
}

if (args.Length != 2 || args[0] is not ("probe" or "open" or "read"))
{
    Console.Error.WriteLine(usage);
    return 2;
}

if (!OperatingSystem.IsWindows())
{
    Console.Error.WriteLine("The supplied Lockhub SDK requires Windows.");
    return 2;
}

var operation = args[0];
try
{
    using var sdk = new LockhubSdk(args[1]);
    Console.WriteLine($"MF308V3 SDK loaded on {RuntimeInformation.ProcessArchitecture}. Required exports are present.");
    if (operation == "probe") return 0;

    var pin = ReadSetting("LOCKHUB_SITE_PIN");
    var registrationCode = ReadSetting("LOCKHUB_REGISTRATION_CODE");
    var port = ReadSetting("LOCKHUB_ENCODER_PORT");
    var sectorSetting = ReadSetting("LOCKHUB_ENCODER_SECTOR");
    if (!uint.TryParse(sectorSetting, NumberStyles.None, CultureInfo.InvariantCulture, out var sector) || sector == 0)
        throw new PilotException("Use the encoder sector configured in Lockhub as a positive integer.");

    sdk.Initialize(pin, registrationCode, port, sector);
    Console.WriteLine("The SDK returned a driver handle. A card read is needed to verify encoder communication.");
    if (operation == "open") return 0;

    var guestCard = sdk.ReadCard();
    Console.WriteLine(guestCard ? "The SDK read a guest card." : "The SDK read a card it did not classify as a guest card.");
    return 0;
}
catch (PilotException error)
{
    Console.Error.WriteLine(error.Message);
    return 1;
}
catch (Exception error) when (error is ArgumentException or IOException or UnauthorizedAccessException)
{
    Console.Error.WriteLine("Check that the SDK DLL directory is accessible from this account.");
    return 1;
}

static string ReadSetting(string name)
{
    var value = Environment.GetEnvironmentVariable(name);
    if (string.IsNullOrWhiteSpace(value)) throw new PilotException($"Set {name} in this Windows session before using the encoder.");
    return value;
}
