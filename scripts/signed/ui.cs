using System;
using System.Text;
using System.Threading;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Windows.Automation;
using System.Windows.Forms;

public static class DesktopUI {
    private delegate bool Callback(IntPtr w, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(Callback callback, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr w, Callback callback, IntPtr data);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out int pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr w);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr w);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr w, StringBuilder s, int size);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr w, StringBuilder s, int size);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr w, int msg, IntPtr wp, IntPtr lp);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(int flags, bool inherit, int access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr d);
    public static bool Interactive() {
        var d = OpenInputDesktop(0,false,1);
        if (d == IntPtr.Zero) return false;
        CloseDesktop(d);
        return Environment.UserInteractive;
    }
    static string Class(IntPtr w) {
        var s = new StringBuilder(128);
        GetClassName(w,s,128);
        return s.ToString();
    }
    public static IntPtr Window(int pid) {
        IntPtr found = IntPtr.Zero;
        EnumWindows(delegate(IntPtr w, IntPtr data) {
            int owner;
            GetWindowThreadProcessId(w,out owner);
            if (owner == pid && IsWindowVisible(w) && Class(w) == "Chrome_WidgetWin_1") found = w;
            return true;
        },IntPtr.Zero);
        return found;
    }
    public static bool Focus(IntPtr w) {
        if (GetForegroundWindow() != w) {
            SetForegroundWindow(w);
            Thread.Sleep(120);
        }
        return GetForegroundWindow() == w;
    }
    public static void Key(IntPtr w, string keys) {
        if (!Focus(w)) throw new Exception("focus");
        SendKeys.SendWait(keys);
    }
    public static int Nodes, Edits, Combos, Documents;
    public static int Draft(IntPtr w) {
        var root = AutomationElement.FromHandle(w);
        var fields = root.FindAll(TreeScope.Descendants,Condition.TrueCondition);
        Nodes = fields.Count;
        Edits = Combos = Documents = 0;
        foreach (AutomationElement field in fields) {
            var type = field.Current.ControlType;
            if (type == ControlType.Document) Documents++;
            if (type == ControlType.Edit) Edits++;
            else if (type == ControlType.ComboBox) Combos++;
            else continue;
            if (field.Current.BoundingRectangle.Width < 220) continue;
            if (field.Current.IsOffscreen || field.Current.IsPassword || !field.Current.IsKeyboardFocusable ||
                field.Current.Name.ToLowerInvariant().Contains("search")) continue;
            if (!Focus(w)) return -2;
            field.SetFocus();
            Thread.Sleep(200);
            if (!field.Current.HasKeyboardFocus) continue;
            Clipboard.Clear();
            Key(w,"^aWinDraft^a^c");
            Thread.Sleep(300);
            string value = Clipboard.GetText().Trim();
            Clipboard.Clear();
            if (value == "WinDraft") { Key(w,"{RIGHT}"); return 1; }
        }
        return Edits + Combos == 0 ? 0 : -1;
    }
    public static HashSet<IntPtr> Seen = new HashSet<IntPtr>();
    public static int Dialogs(int pid) {
        EnumWindows(delegate(IntPtr w, IntPtr data) {
            int owner;
            GetWindowThreadProcessId(w,out owner);
            if (owner != pid || !IsWindowVisible(w) || Class(w) != "#32770" || Seen.Contains(w)) return true;
            EnumChildWindows(w,delegate(IntPtr b,IntPtr unused) {
                if (Class(b) != "Button" || !IsWindowEnabled(b)) return true;
                var s = new StringBuilder(256);
                GetWindowText(b,s,256);
                var title = s.ToString().Replace("&","").Trim();
                if (title == "Discard and leave" || title == "Quit" || title == "放弃更改并离开" || title == "退出") {
                    Seen.Add(w);
                    PostMessage(b,0xF5,IntPtr.Zero,IntPtr.Zero);
                    return false;
                }
                return true;
            },IntPtr.Zero);
            return true;
        },IntPtr.Zero);
        return Seen.Count;
    }
}
