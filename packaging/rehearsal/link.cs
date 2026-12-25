// WScript.Shell writes the target. The shell property store owns System.AppUserModel.ID.
using System;
using System.Runtime.InteropServices;

public static class BetaLink {
    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface Store {
        void GetCount(out uint count);
        void GetAt(uint index, out Key key);
        void GetValue(ref Key key, out Variant value);
        void SetValue(ref Key key, ref Variant value);
        void Commit();
    }
    [StructLayout(LayoutKind.Sequential, Pack=4)]
    struct Key { public Guid id; public uint pid; }
    [StructLayout(LayoutKind.Explicit, Size=24)]
    struct Variant {
        [FieldOffset(0)] public ushort type;
        [FieldOffset(8)] public IntPtr text;
    }
    [DllImport("shell32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, PreserveSig=false)]
    static extern void SHGetPropertyStoreFromParsingName(string path, IntPtr context,
        uint flags, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out Store store);
    [DllImport("ole32.dll")] static extern int PropVariantClear(ref Variant value);

    public static string AppId(string path, string set) {
        var key = new Key { id = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = 5 };
        var iid = typeof(Store).GUID;
        Store store;
        SHGetPropertyStoreFromParsingName(path, IntPtr.Zero, String.IsNullOrEmpty(set) ? 0u : 2u, ref iid, out store);
        Variant value = new Variant();
        try {
            if (String.IsNullOrEmpty(set)) {
                store.GetValue(ref key, out value);
                return value.type == 31 ? Marshal.PtrToStringUni(value.text) : null;
            }
            value.type = 31; // VT_LPWSTR
            value.text = Marshal.StringToCoTaskMemUni(set);
            store.SetValue(ref key, ref value);
            store.Commit();
            return set;
        } finally {
            PropVariantClear(ref value);
            Marshal.FinalReleaseComObject(store);
        }
    }
}
