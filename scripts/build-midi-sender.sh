#!/bin/sh
# Rebuild the WinRT MIDI SysEx sender (needs the .NET 8 SDK).
# Requires Windows 11 with the April-2024 cumulative (KB5036892) for MIDI delivery.
set -eu
cd "$(dirname "$0")/deckhand-midi"
dotnet publish -c Release -r win-x64 --self-contained false -o ../../bin/deckhand-midi
