// DeckhandMidi: sends a SysEx string to a MIDI output port by name via the
// Windows.Devices.Midi (WinRT) API. winmm is proxied on this Windows build and
// returns NOTSUPPORTED; the MIDI 1.0 UWP stack works.
// Build (one-time, from app/): see scripts/build-midi-sender.sh
// Usage: DeckhandMidi.exe "DeckFetch" "Dpath\to\file.mp3"
using System;
using System.Text;
using Windows.Devices.Enumeration;
using Windows.Devices.Midi;
using Windows.Storage.Streams;

class DeckhandMidi
{
    static int Main(string[] args)
    {
        string port = args.Length > 0 ? args[0] : "DeckFetch";
        string payload = args.Length > 1 ? args[1] : "ping";
        try
        {
            string selector = MidiOutPort.GetDeviceSelector();
            var infos = DeviceInformation.FindAllAsync(selector).AsTask().GetAwaiter().GetResult();
            foreach (var inf in infos)
            {
                if (Environment.GetEnvironmentVariable("DECKHAND_MIDI_VERBOSE") != null) Console.WriteLine("out-port: '" + inf.Name + "'");
                if ((inf.Name ?? "").Trim() == port)
                {
                    var mp = MidiOutPort.FromIdAsync(inf.Id).AsTask().GetAwaiter().GetResult();
                    var raw = new byte[payload.Length + 2];
                    raw[0] = 0xF0;
                    Encoding.ASCII.GetBytes(payload, 0, payload.Length, raw, 1);
                    raw[raw.Length - 1] = 0xF7;
                    var buf = Windows.Security.Cryptography.CryptographicBuffer.CreateFrom(raw);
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
    }
}
