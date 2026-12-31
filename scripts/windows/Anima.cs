// Windows desktop host and self-contained, per-user installer. Compiled with .NET Framework.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyProduct("Anima")]
[assembly: AssemblyCompany("Anima Contributors")]
[assembly: AssemblyVersion("1.5.1.0")]
[assembly: AssemblyFileVersion("1.5.1.0")]
[assembly: AssemblyInformationalVersion("1.5.1")]

internal static class Anima {
    static readonly bool Silent = Environment.GetEnvironmentVariable("ANIMA_NO_BROWSER") == "1";
    static readonly string Version = ((AssemblyInformationalVersionAttribute)Attribute.GetCustomAttribute(
        Assembly.GetExecutingAssembly(), typeof(AssemblyInformationalVersionAttribute))).InformationalVersion;
    static readonly string Base = AppDomain.CurrentDomain.BaseDirectory;
    static bool Preview;
    static string PreviewRoot { get { return DirectoryAt("LOCALAPPDATA", "AnimaPreview"); } }
    static string Programs { get {
        return Preview ? Path.Combine(PreviewRoot, "Programs") : DirectoryAt("LOCALAPPDATA", @"Programs\Anima");
    } }
    static string Caption { get { return Preview ? "Anima · 独立试用" : "Anima"; } }
    static void EnsurePrivateFolder(string folder) {
        Directory.CreateDirectory(folder);
        if ((File.GetAttributes(folder) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("试用目录包含链接，未打开数据。");
    }
    static string DirectoryAt(string key, string child) {
        string root = Environment.GetEnvironmentVariable(key);
        if (String.IsNullOrEmpty(root) || !Path.IsPathRooted(root))
            throw new IOException("未能定位本机用户目录。");
        return Path.Combine(root, child);
    }

    static void Alert(string text) {
        if (Silent) Console.Error.WriteLine(text);
        else MessageBox.Show(text, Caption, MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }

    static bool Ask(string text) {
        if (Silent) { Console.Error.WriteLine(text); return Environment.GetEnvironmentVariable("ANIMA_RESCUE") == "1"; }
        return MessageBox.Show(text, Caption, MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes;
    }

    [STAThread]
    static int Main(string[] args) {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try {
            if (!Environment.Is64BitOperatingSystem) throw new IOException("此版本需要 Windows x64。");
#if SETUP
            if (args.Length > 1 || (args.Length == 1 && args[0] != "--preview"))
                throw new IOException("无法识别安装参数，未更改任何文件。");
#if PREVIEW
            // The one-click trial cannot switch to a normal install, even if renamed.
            Preview = true;
#else
            Preview = args.Length == 1;
#endif
#else
            string option = args.Length == 1 ? args[0] : "";
            if (args.Length > 1 || (option != "" && option != "--preview" && option != "--exit"
                && option != "--login" && option != "--login-quiet"))
                throw new IOException("无法识别启动参数。");
            // Keep direct launches of the trial host isolated as well.
            string trial = Path.Combine(PreviewRoot, "Programs", Version);
            Preview = (args.Length == 1 && args[0] == "--preview") ||
                String.Equals(Path.GetFullPath(Base).TrimEnd('\\'), Path.GetFullPath(trial), StringComparison.OrdinalIgnoreCase);
#endif
            if (Preview) EnsurePrivateFolder(PreviewRoot);
            int port = Preview ? 18732 : 8730;
            string custom = Environment.GetEnvironmentVariable(Preview ? "ANIMA_PREVIEW_PORT" : "ANIMA_PORT");
            if (custom != null && (!Int32.TryParse(custom, out port) || port < 1024 || port > 65535))
                throw new IOException("端口无效。");
            string channel = (Preview ? @"Local\Anima-Preview-" : @"Local\Anima-Desktop-") + port;
#if SETUP
            bool created;
            using (var mutex = new Mutex(true, channel + "-Setup", out created)) {
                if (!created) throw new IOException("安装正在进行中，请稍等。");
                return Install(channel);
            }
#else
            bool first;
            using (var open = new EventWaitHandle(false, EventResetMode.AutoReset, channel, out first))
            using (var quit = new EventWaitHandle(false, EventResetMode.AutoReset, channel + "-Exit")) {
                if (args.Length == 1 && args[0] == "--exit") { if (!first) quit.Set(); return 0; }
                bool login = option == "--login" || option == "--login-quiet";
                if (login && Preview) return 1;
                if (!first) { if (!login) open.Set(); return 0; }
                return Run(port, open, quit, option == "--login-quiet");
            }
#endif
        } catch (Exception e) {
            Alert(e.Message);
            return 1;
        }
    }

#if SETUP
    static string Digest(Stream stream) {
        using (var hash = SHA256.Create())
            return BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    static string RelativePath(string folder, string name) {
        string full = Path.GetFullPath(Path.Combine(folder, name));
        if (!full.StartsWith(folder + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
            || name.Contains(":") || Path.IsPathRooted(name))
            throw new InvalidDataException("安装文件位置异常。");
        return full;
    }

    static bool Complete(string folder, Dictionary<string, string> files, ProgressBar bar, int start, int end) {
        if (!Directory.Exists(folder)) return false;
        var todo = new Stack<string>();
        todo.Push(folder);
        int count = 0;
        while (todo.Count > 0) {
            string path = todo.Pop();
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("程序目录含有链接，请检查目录后再安装。");
            foreach (string child in Directory.EnumerateDirectories(path)) todo.Push(child);
            foreach (string file in Directory.EnumerateFiles(path)) {
                string key = file.Substring(folder.Length + 1).Replace('\\', '/');
                string expected;
                if (!files.TryGetValue(key, out expected) || (File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0)
                    return false;
                using (var input = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) {
                    if (Digest(input) != expected) return false;
                }
                int value = start + (++count * (end - start)) / files.Count;
                if (bar.Value != value) { bar.Value = value; Application.DoEvents(); }
            }
        }
        return count == files.Count;
    }

    static bool Running(string name) {
        EventWaitHandle handle;
        if (!EventWaitHandle.TryOpenExisting(name, out handle)) return false;
        handle.Dispose();
        return true;
    }

    static bool ReopenOrStop(string channel, string root, string exe, bool complete) {
        if (!Running(channel)) return false;
        bool managed = false;
        bool same = false;
        foreach (var process in Process.GetProcessesByName("Anima")) {
            using (process) {
                try {
                    string candidate = process.MainModule.FileName;
                    string folder = Path.GetDirectoryName(candidate);
                    if (!String.Equals(Path.GetDirectoryName(folder), root, StringComparison.OrdinalIgnoreCase)) continue;
                    managed = true;
                    if (String.Equals(exe, candidate, StringComparison.OrdinalIgnoreCase)) same = true;
                } catch (InvalidOperationException) { }
                catch (System.ComponentModel.Win32Exception) { }
            }
        }
        if (!managed)
            throw new IOException("检测到另一处安装的 Anima。请先从其托盘菜单退出，再运行安装程序。");
        if (complete && same) {
            using (var request = EventWaitHandle.OpenExisting(channel)) request.Set();
            return true;
        }
        // Never launch code found in an old installation, or terminate a process.
        // Its tray host closes the pipe, allowing the database to shut down normally.
        using (var quit = EventWaitHandle.OpenExisting(channel + "-Exit")) quit.Set();
        var elapsed = Stopwatch.StartNew();
        while (Running(channel)) {
            if (elapsed.Elapsed.TotalSeconds > 100)
                throw new IOException("正在等待旧版保存记忆。请从托盘退出后重新安装。");
            Thread.Sleep(120);
            Application.DoEvents();
        }
        return false;
    }

    static void SwitchDirectory(string dest, string stage) {
        string saved = dest + ".previous-" + Guid.NewGuid().ToString("N");
        bool hadPrevious = Directory.Exists(dest);
        if (hadPrevious) {
            if ((File.GetAttributes(dest) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("程序目录含有链接，未替换任何文件。");
            var elapsed = Stopwatch.StartNew();
            while (true) {
                try { Directory.Move(dest, saved); break; }
                catch (IOException) {
                    if (elapsed.Elapsed.TotalSeconds > 10) throw;
                    Thread.Sleep(150);
                    Application.DoEvents();
                }
            }
        }
        try { Directory.Move(stage, dest); }
        catch {
            if (hadPrevious && !Directory.Exists(dest)) Directory.Move(saved, dest);
            throw;
        }
    }

    static int Install(string channel) {
        var root = Programs;
        var dest = Path.Combine(root, Version);
        var exe = Path.Combine(dest, "Anima.exe");
        using (var window = new Form()) {
            window.Text = Caption;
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
            window.Controls.Add(new Label { Left = 25, Top = 96, Width = 390, Text = Preview ? "独立保存试用数据，不更改日常记忆库和应用配置。" : "仅安装到当前用户，完成后自动打开浏览器。", ForeColor = Color.FromArgb(82,103,130) });
            if (!Silent) { window.Show(); window.Refresh(); }
            Directory.CreateDirectory(root);
            if ((File.GetAttributes(root) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("程序目录含有链接，未开始安装。");
            var assembly = Assembly.GetExecutingAssembly();
            var files = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            string expected;
            label.Text = "正在校验安装包";
            window.Refresh();
            using (var reader = new StreamReader(assembly.GetManifestResourceStream("Anima.sha256"))) {
                expected = reader.ReadLine();
                string line;
                while ((line = reader.ReadLine()) != null) {
                    string[] pair = line.Split('\t');
                    if (pair.Length != 2 || pair[0].Length != 64) throw new InvalidDataException("文件清单无效。");
                    files.Add(pair[1], pair[0]);
                }
            }
            using (var source = assembly.GetManifestResourceStream("Anima.zip")) {
                if (Digest(source) != expected || !files.ContainsKey("Anima.exe"))
                    throw new InvalidDataException("安装包校验失败，请重新下载。");
            }
            bar.Value = 5;
            bool complete = Complete(dest, files, bar, 5, 30);
            string stage = Path.Combine(root, "setup-" + Guid.NewGuid().ToString("N"));
            if (!complete) {
                label.Text = Directory.Exists(dest) ? "正在修复程序文件" : "正在安装 Anima";
                window.Refresh();
                Directory.CreateDirectory(stage);
                using (var stream = assembly.GetManifestResourceStream("Anima.zip"))
                using (var zip = new ZipArchive(stream, ZipArchiveMode.Read)) {
                    if (files.Count != zip.Entries.Count) throw new InvalidDataException("安装包清单不完整。");
                    int index = 0;
                    int start = bar.Value;
                    foreach (var file in zip.Entries) {
                        if (!files.ContainsKey(file.FullName)) throw new InvalidDataException("安装包包含未知文件。");
                        string target = RelativePath(stage, file.FullName);
                        Directory.CreateDirectory(Path.GetDirectoryName(target));
                        using (Stream input = file.Open())
                        using (var output = new FileStream(target, FileMode.CreateNew, FileAccess.Write)) {
                            input.CopyTo(output);
                            if (output.Length != file.Length) throw new InvalidDataException("安装包不完整。");
                        }
                        int progress = start + (++index * (73 - start)) / files.Count;
                        if (bar.Value != progress) { bar.Value = progress; Application.DoEvents(); }
                    }
                }
                label.Text = "正在检查程序文件";
                window.Refresh();
                if (!Complete(stage, files, bar, 73, 94))
                    throw new InvalidDataException("程序文件校验失败，请检查可用空间并重新运行安装程序。");
            }
            label.Text = "正在切换版本";
            window.Refresh();
            bool reopened = ReopenOrStop(channel, root, exe, complete);
            if (!complete) SwitchDirectory(dest, stage);
            bar.Value = 100;
            label.Text = "正在唤醒 Anima";
            window.Refresh();
            if (Preview) {
                if (!reopened)
                    Process.Start(new ProcessStartInfo(exe, "--preview") { WorkingDirectory = dest, UseShellExecute = false });
                return 0;
            }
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
            string startup = LoginShortcut.Exchange(root, exe, Silent, "-", "upgrade");
            if (startup == "stale") Alert("登录启动项已变化，请在通用设置里核对。");
            if (!reopened) Process.Start(new ProcessStartInfo(exe) { WorkingDirectory = dest, UseShellExecute = false });
        }
        return 0;
    }
#else
    static void Browse(string url) {
        if (Silent) return;
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
        catch (Exception) { Alert("无法启动默认浏览器。请检查浏览器设置，再双击托盘图标。"); }
    }

    static int Run(int port, EventWaitHandle open, EventWaitHandle quit, bool quietLogin) {
        var info = new ProcessStartInfo(Path.Combine(Base, @"runtime\python.exe"),
            "-B -X utf8 -m anima.server.desktop " + port + " --tray") {
            WorkingDirectory = Base, CreateNoWindow = true, UseShellExecute = false,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
        };
        // Set overrides on the service only. A newly opened browser keeps
        // the normal user profile and never inherits the trial data path.
        info.EnvironmentVariables.Remove("ANIMA_ISOLATED_PREVIEW");
        if (Preview) {
            var profiles = Path.Combine(PreviewRoot, "Profiles");
            var data = Path.Combine(profiles, Version);
            EnsurePrivateFolder(profiles);
            EnsurePrivateFolder(data);
            info.EnvironmentVariables["ANIMA_ISOLATED_PREVIEW"] = "1";
            info.EnvironmentVariables["ANIMA_SCAN_DRIVES"] = "0";
            info.EnvironmentVariables["ANIMA_DATA"] = data;
        }
        var url = "http://127.0.0.1:" + port + "/";
        using (var icon = new NotifyIcon())
        using (var menu = new ContextMenuStrip())
        using (var service = new Process())
        using (var timer = new System.Windows.Forms.Timer())
        using (var ready = new AutoResetEvent(false)) {
            icon.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            icon.Text = Caption + " · 正在启动";
            icon.ContextMenuStrip = menu;
            icon.Visible = !Silent;
            bool opened = false;
            var events = new ConcurrentQueue<string>();
            var serviceStatus = menu.Items.Add("正在启动服务");
            var links = menu.Items.Add("正在读取连接");
            serviceStatus.Enabled = links.Enabled = false;
            menu.Items.Add(new ToolStripSeparator());
            Action<string> request = line => {
                if (!opened || service.HasExited) return;
                try { service.StandardInput.WriteLine(line); }
                catch (IOException) {
                    if (line == "open" || line == "settings") Alert("服务已停止，请重新打开 Anima。");
                }
            };
            var show = menu.Items.Add("打开 " + Caption, null, (s,e) => request("open"));
            var settings = menu.Items.Add("通用设置", null, (s,e) => request("settings"));
            show.Enabled = settings.Enabled = false;
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出 " + Caption, null, (s,e) => quit.Set());
            icon.DoubleClick += (s,e) => request("open");
            icon.BalloonTipClicked += (s,e) => request("open");
            menu.Opening += (s,e) => request("status");
            service.StartInfo = info;
            service.OutputDataReceived += (s,e) => {
                if (e.Data == "ANIMA_READY") ready.Set();
                else if (e.Data != null && e.Data.Length <= (e.Data.StartsWith("ANIMA_NOTE ", StringComparison.Ordinal) ? 1100 : 110)
                    && e.Data.StartsWith("ANIMA_", StringComparison.Ordinal))
                    events.Enqueue(e.Data);
            };
            // Do not persist user data, prompts or provider errors in desktop logs.
            service.ErrorDataReceived += (s,e) => {};
            service.Start();
            service.BeginOutputReadLine();
            service.BeginErrorReadLine();
            var clock = Stopwatch.StartNew();
            int exit = 0;
            long lastStatus = 0, nextCheck = 0;
            var waking = new Regex(@"^ANIMA_RESCUE (broken|gone) (\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d)$");
            timer.Interval = 180;
            timer.Tick += (s,e) => {
                if (quit.WaitOne(0)) { Application.ExitThread(); return; }
                string first;
                if (!opened && events.TryPeek(out first) && first.StartsWith("ANIMA_RESCUE", StringComparison.Ordinal)) {
                    events.TryDequeue(out first);
                    Match lost = waking.Match(first);
                    if (lost.Success) {
                        // The question may stay open for a while, and it must not be asked twice.
                        timer.Stop();
                        bool gone = lost.Groups[1].Value == "gone";
                        string day = Int32.Parse(lost.Groups[3].Value) + " 月 " + Int32.Parse(lost.Groups[4].Value) + " 日 " + lost.Groups[5].Value;
                        bool yes = Ask((gone ? "找不到原来的记忆库了。" : "记忆库里有读不出来的地方，可能是断电或硬盘出错造成的。")
                            + "\n\n要换回 " + day + " 的自动备份吗？在那之后的聊天和记忆不在里面。"
                            + (gone ? "\n\n选「否」会重新开始，备份还会留着。" : "坏掉的这份会留在电脑上。\n\n选「否」会照旧打开试试。"));
                        try { service.StandardInput.WriteLine(yes ? "rescue" : "keep"); } catch (IOException) { }
                        clock.Restart();
                        timer.Start();
                    } else if (first == "ANIMA_RESCUED no") {
                        timer.Stop();
                        Alert("自动备份也没能打开，没有改动任何文件。请先把记忆目录整个复制一份，再到项目主页求助。");
                        clock.Restart();
                        timer.Start();
                    }
                    return;
                }
                if (service.HasExited || (!opened && clock.Elapsed.TotalSeconds > 90)) {
                    timer.Stop();
                    exit = 1;
                    int code = service.HasExited ? service.ExitCode : 0;
                    if (code == 3) Alert("记忆库已打开。请先关闭其他版本的 Anima。");
                    else if (code == 4) Alert("端口 " + port + " 已被占用。请关闭占用该端口的程序，再启动 Anima。记忆库未更改。");
                    else if (code == 5) Alert("无法打开或升级记忆库。请检查磁盘空间、目录权限及数据版本。升级前的恢复点在记忆目录的 recovery 文件夹中。");
                    else if (code == 6) Alert("记忆库读不出来了，也没有换回备份。请先不要删除任何文件，把记忆目录整个复制一份，再到项目主页求助。");
                    else Alert("服务尚未就绪。请检查磁盘空间，并重新打开 Anima。");
                    Application.ExitThread();
                    return;
                }
                if (ready.WaitOne(0)) {
                    bool firstStart = !opened;
                    opened = show.Enabled = settings.Enabled = true;
                    nextCheck = 0;
                    if (firstStart && !quietLogin) request("open");
                }
                if (!opened) return;
                if (open.WaitOne(0)) request("open");
                long now = clock.ElapsedMilliseconds;
                if (now >= nextCheck) {
                    nextCheck = now + 30000;
                    request("status");
                }
                string line;
                while (events.TryDequeue(out line)) {
                    Match page = Regex.Match(line, @"^ANIMA_(OPEN|SETTINGS) ([a-zA-Z0-9_-]{43})$");
                    if (page.Success) {
                        Browse(url + "#unlock=" + page.Groups[2].Value
                            + (page.Groups[1].Value == "SETTINGS" ? "&view=general" : ""));
                        continue;
                    }
                    // A reminder the owner asked for. It is shown once and never written anywhere.
                    Match note = Regex.Match(line, @"^ANIMA_NOTE ([A-Za-z0-9+/=]{4,240}) ([A-Za-z0-9+/=]{4,820})$");
                    if (note.Success) {
                        try {
                            string said = Encoding.UTF8.GetString(Convert.FromBase64String(note.Groups[2].Value));
                            if (!Silent) icon.ShowBalloonTip(20000, Encoding.UTF8.GetString(Convert.FromBase64String(note.Groups[1].Value)),
                                said.Length > 250 ? said.Substring(0, 250) : said, ToolTipIcon.None);
                        } catch (FormatException) { }
                        continue;
                    }
                    Match summary = Regex.Match(line, @"^ANIMA_LINKS ([0-9]{1,8}) ([0-9]{1,8}) ([0-9]{1,8})$");
                    if (summary.Success) {
                        lastStatus = now;
                        serviceStatus.Text = "本地服务运行中";
                        links.Text = "已配对 DSH " + summary.Groups[1].Value + " · AstrBot " + summary.Groups[2].Value
                            + " · 已配置应用 " + summary.Groups[3].Value;
                        icon.Text = Caption + " · 运行中 · 双击打开";
                    } else if (line == "ANIMA_BUSY") lastStatus = 0;
                    else if (!Preview) {
                        Match cmd = Regex.Match(line,
                            @"^ANIMA_STARTUP ([0-9a-f]{32}) (-|off|quiet|window|old_quiet|old_window) (read|off|quiet|window)$");
                        if (cmd.Success) {
                            string answer = LoginShortcut.Exchange(Programs, Application.ExecutablePath, Silent,
                                cmd.Groups[2].Value, cmd.Groups[3].Value);
                            request("startup " + cmd.Groups[1].Value + " " + answer);
                        }
                    }
                }
                if (lastStatus == 0 || now - lastStatus > 45000) {
                    serviceStatus.Text = "正在确认服务状态";
                    links.Text = "等待连接信息";
                    icon.Text = Caption + " · 检查服务中";
                }
            };
            try { timer.Start(); Application.Run(); }
            finally {
                icon.Visible = false;
                if (!service.HasExited) {
                    service.StandardInput.Close();
                    service.WaitForExit();
                }
            }
            return exit;
        }
    }
#endif
}
