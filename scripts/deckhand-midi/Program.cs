// DeckhandMidi: sends a SysEx string to a MIDI output port by name via the
// Windows MIDI 1.0 API (Windows.Devices.Midi). winmm is proxied on this
// Windows build and returns NOTSUPPORTED; the UWP MIDI stack works.
// Build: dotnet publish -c Release -r win-x64 --self-contained false -o ../../bin/deckhand-midi
// Usage: DeckhandMidi.exe "DeckFetch" "Dpath\to\file.mp3"
using System;
using System.IO;
using System.Text;
using Windows.Devices.Enumeration;
using Windows.Devices.Midi;
using Windows.Storage;
using Windows.Storage.Streams;

internal static class DeckhandMidi
{
    private static int Main(string[] args)
    {
        string port = args.Length > 0 ? args[0] : "DeckFetch";
        string payload = args.Length > 1 ? args[1] : "ping";
        bool verbose = Environment.GetEnvironmentVariable("DECKHAND_MIDI_VERBOSE") != null;
        string tmp = Path.Combine(Path.GetTempPath(), "deckhand-sysex-" + Guid.NewGuid().ToString("N") + ".syx");
        try
        {
            var raw = new byte[payload.Length + 2];
            raw[0] = 0xF0;
            Encoding.ASCII.GetBytes(payload, 0, payload.Length, raw, 1);
            raw[raw.Length - 1] = 0xF7;
            File.WriteAllBytes(tmp, raw);

            var file = StorageFile.GetFileFromPathAsync(tmp).GetAwaiter().GetResult();
            IBuffer buf = FileIO.ReadBufferAsync(file).GetAwaiter().GetResult();

            string selector = MidiOutPort.GetDeviceSelector();
            var infos = DeviceInformation.FindAllAsync(selector).GetAwaiter().GetResult();
            foreach (var inf in infos)
            {
                if (verbose) Console.WriteLine("out-port: '" + inf.Name + "'");
                if ((inf.Name ?? string.Empty).Trim() == port)
                {
                    var mp = MidiOutPort.FromIdAsync(inf.Id).GetAwaiter().GetResult();
                    var msg = new MidiSystemExclusiveMessage(buf);
                    mp.SendMessage(msg);
                    Console.WriteLine("sysEx sent: " + payload.Length + " chars -> '" + port + "'");
                    return 0;
                }
            }
            Console.WriteLine("port not found: " + port);
            return 1;
        }
        catch (Exception e)
        {
            Console.WriteLine("error: " + e.Message);
            return 2;
        }
        finally
        {
            try { File.Delete(tmp); } catch { }
        }
    }
}
