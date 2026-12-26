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
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string title);
    public static IntPtr Tray() { return FindWindow("Shell_TrayWnd",null); }
    public static bool TrayVisible() { return IsWindowVisible(Tray()); }
    public static int TrayOwner() {
        int owner;
        GetWindowThreadProcessId(Tray(),out owner);
        return owner;
    }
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
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern void mouse_event(int flags, int dx, int dy, int data, IntPtr extra);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr w, out Rect rect);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr w, ref Point pt);
    struct Point { public int x,y; }
    struct Rect { public int left,top,right,bottom; }
    public static int Nodes, Edits, Combos, Documents, Attempts;
    public static string LastError, Driver;
    static bool TypeAndCheck(IntPtr w) {
        Clipboard.SetText("WinDraft");
        Key(w,"^a");
        Key(w,"^v");
        Thread.Sleep(350);
        Clipboard.Clear();
        Key(w,"^a");
        Key(w,"^c");
        Thread.Sleep(350);
        string value = Clipboard.GetText().Trim();
        Clipboard.Clear();
        if (value != "WinDraft") return false;
        Key(w,"{RIGHT}");
        return true;
    }
    static bool ClickField(IntPtr w, int x, int y) {
        if (!Focus(w) || !SetCursorPos(x,y)) return false;
        Thread.Sleep(100);
        mouse_event(2,0,0,0,IntPtr.Zero);
        mouse_event(4,0,0,0,IntPtr.Zero);
        Thread.Sleep(250);
        return TypeAndCheck(w);
    }
    static bool CreatePage(IntPtr w) {
        // Require the signed-out Create heading before using the center
        // of the composer. Never submit, click a suggestion or log page text.
        Clipboard.Clear();
        Key(w,"^a");
        Key(w,"^c");
        Thread.Sleep(300);
        string page = Clipboard.GetText().ToLowerInvariant();
        Clipboard.Clear();
        Key(w,"{ESC}");
        return page.Contains("what would you like to create today") && page.Contains("explore inspiration");
    }
    public static int Draft(IntPtr w) {
        Attempts++;
        try {
            var root = AutomationElement.FromHandle(w);
            var fields = root.FindAll(TreeScope.Descendants,new OrCondition(
                new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Edit),
                new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.ComboBox),
                new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Document)));
            Nodes = fields.Count;
            Edits = Combos = Documents = 0;
            foreach (AutomationElement field in fields) {
                try {
                    var type = field.Current.ControlType;
                    if (type == ControlType.Document) { Documents++; continue; }
                    if (type == ControlType.Edit) Edits++; else Combos++;
                    var box = field.Current.BoundingRectangle;
                    if (box.Width < 300 || box.Height < 24 || field.Current.IsOffscreen || field.Current.IsPassword ||
                        (field.Current.Name ?? "").ToLowerInvariant().Contains("search")) continue;
                    if (!Focus(w)) return -2;
                    Driver = "uia";
                    if (ClickField(w,(int)(box.Left + box.Width/2),(int)(box.Top + 16))) return 1;
                } catch (Exception ex) { LastError = ex.GetType().Name; }
            }
        } catch (Exception ex) { LastError = ex.GetType().Name; }
        try {
            if (Attempts >= 5 && CreatePage(w)) {
                Rect rect;
                Point pt = new Point();
                if (GetClientRect(w,out rect) && ClientToScreen(w,ref pt) && rect.right >= 900 && rect.bottom >= 600) {
                    Driver = "heading";
                    if (ClickField(w,pt.x+rect.right*55/100,pt.y+rect.bottom*39/100)) return 1;
                }
            }
        } catch (Exception ex) { LastError = ex.GetType().Name; }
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
