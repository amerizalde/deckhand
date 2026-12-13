using System;
using System.Reflection;
class Probe {
    static void Main() {
        var asm = Assembly.LoadFrom(@"C:\Program Files (x86)\Windows Kits\10\UnionMetadata\10.0.26100.0\Windows.winmd");
        foreach (var t in asm.GetTypes()) {
            if (t.Namespace == "Windows.Devices.Midi" && (t.Name.Contains("Sysex") || t.Name.Contains("Exclusive") || t.Name == "MidiMessage" || t.Name == "MidiOutPort")) {
                Console.WriteLine("== " + t.FullName);
                foreach (var c in t.GetConstructors()) Console.WriteLine("   ctor(" + string.Join(",", Array.ConvertAll(c.GetParameters(), p => p.ParameterType.Name + " " + p.Name)) + ")");
                foreach (var m in t.GetMethods(BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly)) Console.WriteLine("   static " + m.Name + "(" + string.Join(",", Array.ConvertAll(m.GetParameters(), p => p.ParameterType.Name)) + ")");
            }
        }
    }
}
