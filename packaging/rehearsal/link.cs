using System;
using System.IO;
using System.Text;
using System.Runtime.InteropServices.ComTypes;
using Microsoft.Win32.SafeHandles;
using System.Runtime.InteropServices;

public static class BetaLink {
    // IShellLinkW methods in vtable order through SetPath. Never resolve a
    // missing target: uninstall also checks links after removing the executable.
    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ShellLink {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int size, IntPtr data, uint flags);
        void GetIDList(out IntPtr list);
        void SetIDList(IntPtr list);
        void GetDescription(IntPtr text, int size);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string text);
        void GetWorkingDirectory(IntPtr path, int size);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string path);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder args, int size);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string args);
        void GetHotkey(out ushort key);
        void SetHotkey(ushort key);
        void GetShowCmd(out int command);
        void SetShowCmd(int command);
        void GetIconLocation(IntPtr path, int size, out int index);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string path, int index);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path, uint reserved);
        void Resolve(IntPtr window, uint flags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string path);
    }

    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    class Shortcut {}

    public static void Save(string path, string target, string directory) {
        var link = (ShellLink)new Shortcut();
        try {
            link.SetPath(target);
            link.SetWorkingDirectory(directory);
            ((IPersistFile)link).Save(path, true);
        } finally { Marshal.FinalReleaseComObject(link); }
    }

    public static bool Targets(string path, string target) {
        var link = (ShellLink)new Shortcut();
        try {
            ((IPersistFile)link).Load(path, 0); // STGM_READ
            var file = new StringBuilder(32768);
            var args = new StringBuilder(32768);
            link.GetPath(file, file.Capacity, IntPtr.Zero, 4); // SLGP_RAWPATH
            link.GetArguments(args, args.Capacity);
            return args.Length == 0 && String.Equals(file.ToString(), target, StringComparison.OrdinalIgnoreCase);
        } finally { Marshal.FinalReleaseComObject(link); }
    }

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

// File IDs survive renames on the same volume. Never trust paths supplied by a journal.
public static class SetupDirectory {
    [StructLayout(LayoutKind.Sequential)]
    struct Info {
        public uint attributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME created, accessed, written;
        public uint volume, high, low, links, indexHigh, indexLow;
    }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern Microsoft.Win32.SafeHandles.SafeFileHandle CreateFile(string path, uint access,
        uint share, IntPtr security, uint creation, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool GetFileInformationByHandle(Microsoft.Win32.SafeHandles.SafeFileHandle handle, out Info info);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool SetFileInformationByHandle(SafeFileHandle handle, int kind, ref byte data, uint size);

    static string Hash(FileStream input) {
        using (var sha = System.Security.Cryptography.SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "");
    }

    public static string LinkStamp(FileStream input) {
        Info info;
        if (!GetFileInformationByHandle(input.SafeFileHandle, out info) ||
            (info.attributes & 0x410) != 0 || (info.indexLow | info.indexHigh) == 0)
            throw new IOException("Cannot identify shortcut");
        return String.Format("{0:X8}:{1:X8}{2:X8}:{3}", info.volume, info.indexHigh, info.indexLow, Hash(input));
    }

    public sealed class UnsafeParentException : IOException {
        public UnsafeParentException() : base("Unsafe parent") {}
    }

    // Pin the directory chain, then hash and mark the same non-redirected
    // file for deletion. No path lookup occurs between verification and delete.
    public static bool RemoveVerified(string root, string path, string digest) {
        var pins = new System.Collections.Generic.Stack<SafeFileHandle>();
        try {
            string dir = Path.GetDirectoryName(path);
            var parents = new System.Collections.Generic.Stack<string>();
            while (!String.Equals(dir, root, StringComparison.OrdinalIgnoreCase)) {
                if (String.IsNullOrEmpty(dir)) throw new IOException("Outside installation");
                parents.Push(dir);
                dir = Path.GetDirectoryName(dir);
            }
            parents.Push(root);
            Info info;
            foreach (string parent in parents) {
                var pin = CreateFile(parent, 0, 3, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero);
                pins.Push(pin);
                if (pin.IsInvalid || !GetFileInformationByHandle(pin, out info) ||
                    (info.attributes & 0x410) != 0x10) throw new UnsafeParentException();
            }
            // GENERIC_READ | DELETE, FILE_SHARE_READ, OPEN_REPARSE_POINT
            using (var file = CreateFile(path, 0x80010000, 1, IntPtr.Zero, 3, 0x00200000, IntPtr.Zero)) {
                if (file.IsInvalid) {
                    int error = Marshal.GetLastWin32Error();
                    if (error == 2) return true;
                    throw new System.ComponentModel.Win32Exception(error);
                }
                if (!GetFileInformationByHandle(file, out info) || (info.attributes & 0x410) != 0)
                    throw new IOException("Unsafe removal candidate");
                using (var input = new FileStream(file, FileAccess.Read)) {
                    string actual = digest.Length == 64 ? Hash(input) : LinkStamp(input);
                    if (!String.Equals(actual, digest, StringComparison.OrdinalIgnoreCase)) return false;
                    byte delete = 1; // FileDispositionInfo
                    if (!SetFileInformationByHandle(file, 4, ref delete, 1))
                        throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
                    return true;
                }
            }
        } finally {
            foreach (var pin in pins) pin.Dispose();
        }
    }

    static string Identity(SafeFileHandle handle) {
        Info info;
        if (handle.IsInvalid || !GetFileInformationByHandle(handle, out info) ||
            (info.attributes & 0x410) != 0x10 || (info.indexLow | info.indexHigh) == 0)
            throw new IOException("Cannot identify directory");
        return String.Format("{0:X8}:{1:X8}{2:X8}", info.volume, info.indexHigh, info.indexLow);
    }

    public static string Identity(string path) {
        using (var handle = CreateFile(path, 0, 7, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero))
            return Identity(handle);
    }

    // FILE_RENAME_INFO, ReplaceIfExists = false. Pin the parent and rename
    // the verified directory handle itself, never a second lookup by name.
    public static void Preserve(string path, string destination, string expected) {
        string parent = Path.GetDirectoryName(path);
        if (Path.GetDirectoryName(destination) != parent) throw new IOException("Different parent");
        using (var pin = CreateFile(parent, 0, 3, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero))
        using (var dir = CreateFile(path, 0x10000, 3, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero)) {
            Identity(pin);
            if (Identity(dir) != expected) throw new IOException("Directory changed");
            byte[] name = Encoding.Unicode.GetBytes(destination);
            int lengthOffset = 2 * IntPtr.Size; // aligned RootDirectory followed by FileNameLength
            byte[] data = new byte[lengthOffset + 4 + name.Length + 2];
            BitConverter.GetBytes(name.Length).CopyTo(data, lengthOffset);
            name.CopyTo(data, lengthOffset + 4);
            if (!SetFileInformationByHandle(dir, 3, ref data[0], (uint)data.Length))
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        }
    }
}
