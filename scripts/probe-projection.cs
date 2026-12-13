using System;
using System.Reflection;
class Probe2 {
    static void Main() {
        Type[] ts = {
            typeof(Windows.Devices.Midi.MidiSystemExclusiveMessage),
            typeof(Windows.Devices.Midi.MidiOutPort),
        };
        foreach (var t in ts) {
            Console.WriteLine("== " + t.FullName);
            foreach (var c in t.GetConstructors())
                Console.WriteLine("   ctor(" + string.Join(",", Array.ConvertAll(c.GetParameters(), p => p.ParameterType.Name + " " + p.Name)) + ")");
            foreach (var m in t.GetMethods(BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly))
                Console.WriteLine("   static " + m.Name + "(" + string.Join(",", Array.ConvertAll(m.GetParameters(), p => p.ParameterType.Name)) + ")");
            foreach (var p in t.GetProperties(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
                Console.WriteLine("   prop " + p.PropertyType.Name + " " + p.Name);
        }
    }
}
