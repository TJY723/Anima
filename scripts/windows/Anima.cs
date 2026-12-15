// Windows desktop host and self-contained, per-user installer. Compiled with .NET Framework.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyProduct("Anima")]
[assembly: AssemblyCompany("Anima Contributors")]
[assembly: AssemblyVersion("0.1.1.0")]
[assembly: AssemblyFileVersion("0.1.1.0")]

internal static class Anima {
    static readonly bool Silent = Environment.GetEnvironmentVariable("ANIMA_NO_BROWSER") == "1";
    static readonly string Version = Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
    static readonly string Base = AppDomain.CurrentDomain.BaseDirectory;
    static string DirectoryAt(string key, string child) {
        string root = Environment.GetEnvironmentVariable(key);
        if (String.IsNullOrEmpty(root) || !Path.IsPathRooted(root))
            throw new IOException("未能定位本机用户目录。");
        return Path.Combine(root, child);
    }

    static void Alert(string text) {
        if (Silent) Console.Error.WriteLine(text);
        else MessageBox.Show(text, "Anima", MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }

    [STAThread]
    static int Main(string[] args) {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try {
            if (!Environment.Is64BitOperatingSystem) throw new IOException("此版本需要 Windows x64。");
#if SETUP
            bool created;
            using (var mutex = new Mutex(true, @"Local\AnimaSetup-" + Version, out created)) {
                if (!created) return 0;
                return Install();
            }
#else
            int port = 8730;
            string custom = Environment.GetEnvironmentVariable("ANIMA_PORT");
            if (custom != null && (!Int32.TryParse(custom, out port) || port < 1024 || port > 65535))
                throw new IOException("端口无效。");
            bool first;
            string channel = @"Local\Anima-Desktop-" + port;
            using (var open = new EventWaitHandle(false, EventResetMode.AutoReset, channel, out first))
            using (var quit = new EventWaitHandle(false, EventResetMode.AutoReset, channel + "-Exit")) {
                if (args.Length == 1 && args[0] == "--exit") { if (!first) quit.Set(); return 0; }
                if (!first) { open.Set(); return 0; }
                return Run(port, open, quit);
            }
#endif
        } catch (Exception e) {
            Alert(e.Message);
            return 1;
        }
    }

#if SETUP
    static int Install() {
        var root = DirectoryAt("LOCALAPPDATA", @"Programs\Anima");
        var dest = Path.Combine(root, Version);
        var exe = Path.Combine(dest, "Anima.exe");
        using (var window = new Form()) {
            window.Text = "Anima";
            window.StartPosition = FormStartPosition.CenterScreen;
            window.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            window.ClientSize = new Size(438, 152);
            window.BackColor = Color.FromArgb(244,247,254);
            window.FormBorderStyle = FormBorderStyle.FixedSingle;
            window.ControlBox = false;
            window.Font = new Font("Microsoft YaHei UI", 10);
            var label = new Label { Left = 26, Top = 24, Width = 390, Height = 38, Text = "正在准备 Anima",
                Font = new Font("Microsoft YaHei UI", 16, FontStyle.Bold), ForeColor = Color.FromArgb(34,55,89) };
            var bar = new ProgressBar { Left = 28, Top = 71, Height = 8, Width = 382, Maximum = 100 };
            window.Controls.Add(label);
            window.Controls.Add(bar);
            window.Controls.Add(new Label { Left = 25, Top = 96, Width = 390, Text = "仅安装到当前用户，完成后自动打开浏览器。", ForeColor = Color.FromArgb(82,103,130) });
            if (!Silent) { window.Show(); window.Refresh(); }
            if (!File.Exists(exe)) {
                if (Directory.Exists(dest)) throw new IOException("安装目录不完整，请保留记忆目录并检查程序目录。");
                string stage = Path.Combine(root, "setup-" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(stage);
                using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Anima.zip"))
                using (var zip = new ZipArchive(stream, ZipArchiveMode.Read)) {
                    int index = 0;
                    foreach (var file in zip.Entries) {
                        string target = Path.GetFullPath(Path.Combine(stage, file.FullName));
                        if (!target.StartsWith(stage + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                            throw new InvalidDataException("安装内容校验失败。");
                        Directory.CreateDirectory(Path.GetDirectoryName(target));
                        using (Stream input = file.Open())
                        using (var output = new FileStream(target, FileMode.CreateNew, FileAccess.Write)) {
                            input.CopyTo(output);
                            if (output.Length != file.Length) throw new InvalidDataException("安装包不完整。");
                        }
                        int progress = (++index * 100) / zip.Entries.Count;
                        if (bar.Value != progress) { bar.Value = progress; Application.DoEvents(); }
                    }
                }
                Directory.Move(stage, dest);
            }
            bar.Value = 100;
            label.Text = "正在唤醒 Anima";
            window.Refresh();
            try {
                string folder = DirectoryAt("APPDATA", @"Microsoft\Windows\Start Menu\Programs");
                Directory.CreateDirectory(folder);
                dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                dynamic link = shell.CreateShortcut(Path.Combine(folder, "Anima.lnk"));
                link.TargetPath = exe;
                link.WorkingDirectory = dest;
                link.IconLocation = exe + ",0";
                link.Description = "打开 Anima 本地记忆空间";
                link.Save();
            } catch (Exception) {
                Alert("无法创建开始菜单快捷方式。下次可直接打开 " + exe);
            }
            Process.Start(new ProcessStartInfo(exe) { WorkingDirectory = dest, UseShellExecute = false });
        }
        return 0;
    }
#else
    static void Browse(string url) {
        if (Silent) return;
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
        catch (Exception) { Alert("无法启动默认浏览器。请检查浏览器设置，再双击托盘图标。"); }
    }

    static int Run(int port, EventWaitHandle open, EventWaitHandle quit) {
        var info = new ProcessStartInfo(Path.Combine(Base, @"runtime\python.exe"),
            "-B -X utf8 -m anima.server.desktop " + port) {
            WorkingDirectory = Base, CreateNoWindow = true, UseShellExecute = false,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
        };
        var url = "http://127.0.0.1:" + port + "/";
        using (var icon = new NotifyIcon())
        using (var menu = new ContextMenuStrip())
        using (var service = new Process())
        using (var timer = new System.Windows.Forms.Timer())
        using (var ready = new ManualResetEvent(false)) {
            icon.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            icon.Text = "Anima · 正在启动";
            icon.ContextMenuStrip = menu;
            icon.Visible = !Silent;
            bool opened = false;
            Action requestOpen = () => {
                if (Silent || !opened || service.HasExited) return;
                try { service.StandardInput.WriteLine("open"); }
                catch (IOException) { Alert("服务已停止，请重新打开 Anima。"); }
            };
            menu.Items.Add("打开 Anima", null, (s,e) => requestOpen());
            menu.Items.Add("退出 Anima", null, (s,e) => quit.Set());
            icon.DoubleClick += (s,e) => requestOpen();
            service.StartInfo = info;
            service.OutputDataReceived += (s,e) => {
                if (e.Data == "ANIMA_READY") ready.Set();
                else if (e.Data != null && e.Data.StartsWith("ANIMA_OPEN ", StringComparison.Ordinal)) {
                    string ticket = e.Data.Substring("ANIMA_OPEN ".Length);
                    if (System.Text.RegularExpressions.Regex.IsMatch(ticket, "^[a-zA-Z0-9_-]{43}$"))
                        Browse(url + "#unlock=" + ticket);
                }
            };
            // Do not persist user data, prompts or provider errors in desktop logs.
            service.ErrorDataReceived += (s,e) => {};
            service.Start();
            service.BeginOutputReadLine();
            service.BeginErrorReadLine();
            var clock = Stopwatch.StartNew();
            int exit = 0;
            timer.Interval = 180;
            timer.Tick += (s,e) => {
                if (quit.WaitOne(0)) { Application.ExitThread(); return; }
                if (service.HasExited || (!opened && clock.Elapsed.TotalSeconds > 90)) {
                    timer.Stop();
                    exit = 1;
                    Alert(service.HasExited && service.ExitCode == 3
                        ? "记忆库已打开。请先关闭其他版本的 Anima。"
                        : "本地服务意外停止。请检查端口 " + port + " 是否被占用，或重新打开 Anima。");
                    Application.ExitThread();
                    return;
                }
                if (!opened && ready.WaitOne(0)) {
                    opened = true;
                    icon.Text = "Anima · 双击打开，右键退出";
                    requestOpen();
                } else if (opened && open.WaitOne(0)) requestOpen();
            };
            try { timer.Start(); Application.Run(); }
            finally {
                icon.Visible = false;
                if (!service.HasExited) {
                    service.StandardInput.Close();
                    service.WaitForExit(10000);
                }
            }
            return exit;
        }
    }
#endif
}
