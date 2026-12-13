# Sends a SysEx string over the Windows.Devices.Midi (WinRT) API to a MIDI port by name.
# Usage: powershell -File midi-sysex.ps1 -Port DeckFetch -SysEx "Dpath\to.mp3"
param([string]$Port = "DeckFetch", [string]$SysEx = "ping", [switch]$List)
[void][Windows.Devices.Midi.MidiOutPort,Windows.Devices.Midi,ContentType=WindowsRuntime]
[void][Windows.Devices.Enumeration.DeviceInformation,Windows.Devices.Enumeration,ContentType=WindowsRuntime]
[void][Windows.Foundation.IAsyncOperation`1,Windows.Foundation,ContentType=WindowsRuntime]
function Await($op, [type]$T) {
  $iface = [Windows.Foundation.IAsyncOperation`1].MakeGenericType($T)
  $typed = $op -as $iface
  if ($null -eq $typed) { throw "cast failed for $T" }
  $st = $typed.Status
  while ($st.ToString() -ne 'Completed') {
    if ($st.ToString() -eq 'Error') { throw ("async error: " + $typed.ErrorCode) }
    Start-Sleep -Milliseconds 40
    $st = $typed.Status
  }
  return $typed.GetResults()
}
$TDevs = [Windows.Devices.Enumeration.DeviceInformationCollection,Windows.Devices.Enumeration,ContentType=WindowsRuntime]
$TPort = [Windows.Devices.Midi.MidiOutPort,Windows.Devices.Midi,ContentType=WindowsRuntime]
$sel = [Windows.Devices.Midi.MidiOutPort]::GetDeviceSelector()
$infos = Await ([Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync($sel)) $TDevs
foreach ($inf in $infos) {
  if ($VerbosePreference -ne "SilentlyContinue") { Write-Output ("out-port: '" + $inf.Name + "'") }
  if ($inf.Name.Trim() -eq $Port -and -not $List) {
    $mp = Await ([Windows.Devices.Midi.MidiOutPort]::GetDeviceSelectorFromIdAsync($inf.Id)) $TPort
    $bytes = New-Object "System.Collections.Generic.List[byte]"
    $bytes.Add([byte]0xF0)
    foreach ($ch in $SysEx.ToCharArray()) { $bytes.Add([byte][char]$ch) }
    $bytes.Add([byte]0xF7)
    $msg = New-Object Windows.Devices.Midi.MidiSysexMessage($bytes, 0)
    $mp.SendMessage($msg)
    Write-Output "sysEx sent via WinRT: $($SysEx.Length) chars -> '$Port'"
    exit 0
  }
}
if (-not $List) { Write-Output "port not found: $Port"; exit 1 }
