# Sends one MIDI short message (or SysEx string) to a loopMIDI port via winmm. Usage:
#   powershell -File midi-ping.ps1 -Port DeckFetch                      # note-on 0x90 0x7F 0x7F
#   powershell -File midi-ping.ps1 -Port DeckFetch -SysEx "Dpath\to.mp3"
param([string]$Port = "DeckFetch", [int]$Status = 0x90, [int]$Data1 = 0x7F, [int]$Data2 = 0x7F,
      [string]$SysEx = "")
Add-Type -Namespace Midi -Name Win -MemberDefinition @'
[DllImport("winmm.dll")] public static extern int midiOutGetNumDevs();
[DllImport("winmm.dll")] public static extern int midiOutGetDevCaps(int uid, out MidiOutCaps caps, int size);
[DllImport("winmm.dll")] public static extern int midiOutOpen(out int hmi, int uid, IntPtr cb, IntPtr dw1, int flags);
[DllImport("winmm.dll")] public static extern int midiOutShortMsg(int hmi, int msg);
[DllImport("winmm.dll", EntryPoint="midiOutLongMsg")] public static extern int midiOutLongMsg(int hmi, ref MIDIHDR hdr, int size);
[DllImport("winmm.dll")] public static extern int midiOutPrepareHeader(int hmi, ref MIDIHDR hdr, int size);
[DllImport("winmm.dll")] public static extern int midiOutUnprepareHeader(int hmi, ref MIDIHDR hdr, int size);
[DllImport("winmm.dll")] public static extern int midiOutClose(int hmi);
[StructLayout(LayoutKind.Sequential)]
public struct MidiOutCaps { [MarshalAs(UnmanagedType.ByValArray, SizeConst=56)] public byte[] raw; }
[StructLayout(LayoutKind.Sequential)]
public struct MIDIHDR { public IntPtr data; public int dataLength; public int flags; public IntPtr lpNext;
  public IntPtr reserved; public int user; public int handle; public int prepared; public int offset;
  [MarshalAs(UnmanagedType.ByValArray, SizeConst=10)] public int[] reserved_array; }
'@
function Get-CapsName($caps) {
  $raw = $caps.raw
  for ($o = 8; $o -le 40; $o++) {
    if ($raw[$o] -ge 32 -and $raw[$o] -le 126) {
      $s = ""; $k = $o
      while ($k -lt $raw.Length -and $raw[$k] -ge 32 -and $raw[$k] -le 126) { $s += [char]$raw[$k]; $k++ }
      if ($s.Length -ge 3) { return $s }
    }
  }
  return ""
}
$caps = New-Object Midi.Win+MidiOutCaps
$caps.raw = New-Object byte[] 56
$n = [Midi.Win]::midiOutGetNumDevs()
for ($i = 0; $i -lt $n; $i++) {
  [void][Midi.Win]::midiOutGetDevCaps($i, [ref]$caps, [System.Runtime.InteropServices.Marshal]::SizeOf($caps))
  $nm = Get-CapsName $caps
  if ($VerbosePreference -ne "SilentlyContinue") { Write-Output ("dev $i = '" + $nm + "'") }
  if ($nm -eq $Port) {
    $h = 0
    if (([Midi.Win]::midiOutOpen([ref]$h, $i, [IntPtr]::Zero, [IntPtr]::Zero, 0)) -ne 0) { Write-Output "open failed: $i"; exit 1 }
    if ($SysEx -ne "") {
      $bytes = New-Object byte[] ($SysEx.Length + 2)
      $bytes[0] = 0xF0
      for ($k = 0; $k -lt $SysEx.Length; $k++) { $bytes[$k+1] = [byte][char]($SysEx[$k]) }
      $bytes[$SysEx.Length+1] = 0xF7
      $gch = [System.Runtime.InteropServices.GCHandle]::Alloc($bytes, [System.Runtime.InteropServices.GCHandleType]::Pinned)
      $hdr = New-Object Midi.Win+MIDIHDR
      $hdr.data = $gch.AddrOfPinnedObject(); $hdr.dataLength = $bytes.Length
      $sz = [System.Runtime.InteropServices.Marshal]::SizeOf($hdr)
      $rp = [Midi.Win]::midiOutPrepareHeader($h, [ref]$hdr, $sz)
      $r = [Midi.Win]::midiOutLongMsg($h, [ref]$hdr, $sz)
      Start-Sleep -Milliseconds 150
      [void][Midi.Win]::midiOutUnprepareHeader($h, [ref]$hdr, $sz)
      $gch.Free()
      Write-Output "sent sysEx len=$($bytes.Length) prep=$rp rc=$r"
    } else {
      $msg = $Status -bor ($Data1 -shl 8) -bor ($Data2 -shl 16)
      $r = [Midi.Win]::midiOutShortMsg($h, $msg)
      Write-Output ("sent 0x{0:X6} rc=$r" -f $msg)
    }
    [void][Midi.Win]::midiOutClose($h)
    exit 0
  }
}
Write-Output "port not found: $Port"; exit 1
