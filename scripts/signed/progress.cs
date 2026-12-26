// This test runs only under the disposable interactive user. It never
// terminates TLS. It accepts one destination and never records headers.
using System;
using System.IO;
using System.Drawing;
using System.Drawing.Imaging;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Windows.Automation;
using System.Windows.Forms;
using System.Text.RegularExpressions;

public sealed class ImageTunnel : IDisposable {
    readonly TcpListener server = new TcpListener(IPAddress.Loopback, 0);
    public int PacRequests, Connections, Limited;
    public long Bytes;
    public volatile bool Armed;
    public string PacUrl { get { return "http://127.0.0.1:" + Port + "/image.pac"; } }
    int Port { get { return ((IPEndPoint)server.LocalEndpoint).Port; } }
    public ImageTunnel() {
        server.Start(8);
        Task.Run((Action)Listen);
    }
    void Listen() {
        try {
            while (true) {
                var socket = server.AcceptTcpClient();
                Task.Run(() => Serve(socket));
            }
        } catch (SocketException) { } catch (ObjectDisposedException) { }
    }
    static void Send(Stream s,string text) {
        var bytes = Encoding.ASCII.GetBytes(text);
        s.Write(bytes,0,bytes.Length);
    }
    void Serve(TcpClient socket) {
        using (socket) try {
            socket.ReceiveTimeout = socket.SendTimeout = 15000;
            var client = socket.GetStream();
            var header = new StringBuilder();
            int c;
            while (header.Length < 8192 && (c=client.ReadByte()) >= 0) {
                header.Append((char)c);
                if (c == 10 && header.ToString().EndsWith("\r\n\r\n")) break;
            }
            var line = header.ToString().Split('\r')[0];
            if (line.StartsWith("GET /image.pac HTTP/1.")) {
                Interlocked.Increment(ref PacRequests);
                var pac = "function FindProxyForURL(url,host){return host==='open-design.ai' && url.indexOf('https:')===0 ? 'PROXY 127.0.0.1:"+Port+"; DIRECT':'DIRECT';}";
                Send(client,"HTTP/1.1 200 OK\r\nContent-Type: application/x-ns-proxy-autoconfig\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: "+pac.Length+"\r\n\r\n"+pac);
                return;
            }
            if (!line.StartsWith("CONNECT open-design.ai:443 HTTP/1.")) return;
            Interlocked.Increment(ref Connections);
            bool slow = Armed && Interlocked.CompareExchange(ref Limited,1,0) == 0;
            using (var remote = new TcpClient()) {
                remote.Connect("open-design.ai",443);
                remote.ReceiveTimeout = remote.SendTimeout = 30000;
                var upstream = remote.GetStream();
                Send(client,"HTTP/1.1 200 Connection Established\r\n\r\n");
                Task.Run(() => { try { client.CopyTo(upstream); } catch (IOException) {} catch (ObjectDisposedException) {} });
                if (!slow) { upstream.CopyTo(client); return; }
                var buffer = new byte[512];
                int n;
                while ((n=upstream.Read(buffer,0,buffer.Length))>0) {
                    if (Bytes >= 6000 && Bytes < 54000) Thread.Sleep(400);
                    client.Write(buffer,0,n);
                    Interlocked.Add(ref Bytes,n);
                }
            }
        } catch (IOException) {} catch (SocketException) {} catch (ObjectDisposedException) {}
    }
    public void Dispose() { server.Stop(); }
    [DllImport("wininet.dll")] static extern bool InternetSetOption(IntPtr h, int option, IntPtr data, int size);
    public static void Refresh() {
        InternetSetOption(IntPtr.Zero,39,IntPtr.Zero,0);
        InternetSetOption(IntPtr.Zero,37,IntPtr.Zero,0);
    }
}

public static class ProgressUI {
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern void mouse_event(int flags,int x,int y,int data,IntPtr extra);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr w,out RECT r);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr w,ref POINT p);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr w,int flag);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w,out int pid);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr w,StringBuilder text,int length);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr w,IntPtr other,int x,int y,int width,int height,int flags);
    struct POINT { public int x,y; }
    struct RECT { public int l,t,r,b; }
    static Rectangle area;
    public static bool Place(IntPtr w) {
        var r = new RECT();
        if (!GetClientRect(w,out r)) return false;
        var outer = AutomationElement.FromHandle(w).Current.BoundingRectangle;
        return SetWindowPos(w,IntPtr.Zero,0,0,1200+(int)outer.Width-r.r,700+(int)outer.Height-r.b,0);
    }
    static bool InApp(int pid) {
        int owner;
        GetWindowThreadProcessId(GetForegroundWindow(),out owner);
        return owner == pid;
    }
    static void Menu(IntPtr w,int pid,string command) {
        if (!DesktopUI.Focus(w)) throw new Exception();
        POINT p = new POINT {x=1016,y=522};
        if (!ClientToScreen(w,ref p) || GetAncestor(WindowFromPoint(p),2) != w || !SetCursorPos(p.x,p.y)) throw new Exception();
        Thread.Sleep(150);
        mouse_event(8,0,0,0,IntPtr.Zero);
        mouse_event(16,0,0,0,IntPtr.Zero);
        Thread.Sleep(500);
        if (!InApp(pid)) throw new Exception();
        SendKeys.SendWait(command);
    }
    [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] static extern bool OpenClipboard(IntPtr owner);
    [DllImport("user32.dll")] static extern bool CloseClipboard();
    [DllImport("user32.dll")] static extern bool EmptyClipboard();
    [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint format);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr h);
    [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr h);
    [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr h);
    public static int Width,Height,Buttons,Matches;
    public static bool CheckImage(IntPtr w,int pid) {
        // The shell can briefly hold the clipboard. Wait for a *new* DIB
        // and check its header directly, without going through OLE.
        uint old = GetClipboardSequenceNumber();
        Menu(w,pid,"{HOME}{ENTER}");
        for(int i=0;i<40;i++) {
            Thread.Sleep(100);
            if (old==GetClipboardSequenceNumber() || !OpenClipboard(IntPtr.Zero)) continue;
            try {
                var dib=GetClipboardData(8);
                if (dib==IntPtr.Zero || GlobalSize(dib).ToUInt64()<40) continue;
                var address=GlobalLock(dib);
                if (address==IntPtr.Zero) continue;
                try {
                    Width=Marshal.ReadInt32(address,4);
                    Height=Math.Abs(Marshal.ReadInt32(address,8));
                } finally { GlobalUnlock(dib); }
                EmptyClipboard();
                return Width==448 && Height==448;
            } finally { CloseClipboard(); }
        }
        return false;
    }
    public static void Save(IntPtr w,int pid) { Menu(w,pid,"{HOME}{DOWN}{ENTER}"); }
    public static bool SaveDialog(int pid) {
        if (!InApp(pid)) return false;
        var name = new StringBuilder(64);
        GetClassName(GetForegroundWindow(),name,64);
        return name.ToString()=="#32770";
    }
    public static void Submit(int pid,string path) {
        if (!SaveDialog(pid)) throw new Exception();
        SendKeys.SendWait("%n");
        Thread.Sleep(150);
        SendKeys.SendWait("^a"+path);
        Thread.Sleep(250);
        if (!SaveDialog(pid)) throw new Exception();
        SendKeys.SendWait("{ENTER}");
        SetCursorPos(150,150);
    }
    public static bool Icon(string file) {
        IntPtr tray=DesktopUI.Tray();
        if (tray==IntPtr.Zero || !DesktopUI.TrayVisible()) return false;
        Buttons=Matches=0;
        var shell=AutomationElement.FromHandle(tray);
        foreach (AutomationElement element in shell.FindAll(TreeScope.Descendants,Condition.TrueCondition)) {
            var item=element.Current;
            if (item.IsOffscreen || (item.ControlType!=ControlType.Button && item.ControlType!=ControlType.ListItem)) continue;
            Buttons++;
            var name=item.Name ?? "";
            var aid=item.AutomationId ?? "";
            if (!Regex.IsMatch(name,@"(?i)\bopen ?design\b") && !aid.Contains("io.open-design.desktop.next.test")) continue;
            Matches++;
            // Only a compact, icon-only taskbar button. Never capture labels,
            // tooltips, notifications or neighboring windows.
            var b=item.BoundingRectangle;
            if (b.Width<24 || b.Width>72 || b.Height<24 || b.Height>64 ||
                Regex.IsMatch(name,@"[:/\\@?=]|[a-fA-F0-9]{16}")) continue;
            var rect=new Rectangle((int)b.Left,(int)b.Top,(int)b.Width,(int)b.Height);
            if (!area.IsEmpty && rect!=area) return false;
            area=rect;
            for (int x=rect.Left+1;x<rect.Right;x+=3)
                for (int y=rect.Top+1;y<rect.Bottom;y+=3)
                    if (GetAncestor(WindowFromPoint(new POINT{x=x,y=y}),2)!=tray) return false;
            using(var bitmap=new Bitmap(rect.Width,rect.Height)) {
                using(var g=Graphics.FromImage(bitmap)) g.CopyFromScreen(rect.Location,Point.Empty,rect.Size);
                bitmap.Save(file,ImageFormat.Png);
            }
            return true;
        }
        return false;
    }
}
