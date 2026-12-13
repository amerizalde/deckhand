using System;
using System.Reflection;
using Windows.Storage.Streams;
class Probe4 {
    static void Main() {
        Type[] ts = { typeof(InMemoryStream), typeof(RandomAccessStream), typeof(FileRandomAccessStream) };
        foreach (var t in ts) {
            Console.WriteLine("== " + t.FullName);
            foreach (var c in t.GetConstructors())
                Console.WriteLine("   ctor(" + string.Join(",", Array.ConvertAll(c.GetParameters(), p => p.ParameterType.Name + " " + p.Name)) + ")");
            foreach (var m in t.GetMethods(BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly))
                Console.WriteLine("   static " + m.Name + "(" + string.Join(",", Array.ConvertAll(m.GetParameters(), p => p.ParameterType.Name)) + ")");
        }
    }
}
