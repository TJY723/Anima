// Per-user Windows sign-in. Never accept a path or a program argument from the web UI.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;

internal static class LoginShortcut {
    const string Description = "Anima · 登录后自动启动";
    static readonly StringComparison Paths = StringComparison.OrdinalIgnoreCase;

    static string StartupFolder(bool isolated) {
        // The isolated launcher must never fall back to the desktop user's shell folders.
        if (isolated) {
            string home = Environment.GetEnvironmentVariable("USERPROFILE");
            string roaming = Environment.GetEnvironmentVariable("APPDATA");
            if (String.IsNullOrEmpty(home) || !Path.IsPathRooted(home)
                || !String.Equals(Path.Combine(home, @"AppData\Roaming"), roaming, Paths))
                throw new IOException("Missing isolated user profile");
            return Path.Combine(roaming, @"Microsoft\Windows\Start Menu\Programs\Startup");
        }
        return Environment.GetFolderPath(Environment.SpecialFolder.Startup, Environment.SpecialFolderOption.DoNotVerify);
    }

    static bool LocalFolder(string folder) {
        if (String.IsNullOrEmpty(folder) || !Regex.IsMatch(folder, @"^[A-Za-z]:\\")) return false;
        for (var current = new DirectoryInfo(folder); current != null; current = current.Parent) {
            if (current.Exists && (current.Attributes & FileAttributes.ReparsePoint) != 0) return false;
        }
        return true;
    }

    static string Read(string path, string root, string exe) {
        if (Directory.Exists(path)) return "foreign";
        FileAttributes attrs;
        try { attrs = File.GetAttributes(path); }
        catch (FileNotFoundException) { return "off"; }
        catch (DirectoryNotFoundException) { return "off"; }
        if ((attrs & FileAttributes.ReparsePoint) != 0) return "foreign";
        long size = new FileInfo(path).Length;
        if (size < 76 || size > 65536) return "foreign";

        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        dynamic link = null;
        try {
            link = shell.CreateShortcut(path);
            string args = link.Arguments;
            string target = link.TargetPath;
            if ((string)link.Description != Description || (args != "--login" && args != "--login-quiet")
                || String.IsNullOrEmpty(target) || !target.StartsWith(root + "\\", Paths)
                || !Regex.IsMatch(target.Substring(root.Length + 1),
                    @"^[0-9]+\.[0-9]+\.[0-9]+(?:-rc\.[0-9]+)?\\Anima\.exe$", RegexOptions.IgnoreCase)
                || !String.Equals((string)link.WorkingDirectory, Path.GetDirectoryName(target), Paths))
                return "foreign";
            string mode = args == "--login" ? "window" : "quiet";
            return String.Equals(target, exe, Paths) ? mode : "old_" + mode;
        } catch (COMException) {
            return "foreign";
        } finally {
            if (link != null) Marshal.FinalReleaseComObject(link);
            Marshal.FinalReleaseComObject(shell);
        }
    }

    static void Write(string file, string exe, string mode) {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        dynamic link = null;
        try {
            link = shell.CreateShortcut(file);
            link.TargetPath = exe;
            link.Arguments = mode == "quiet" ? "--login-quiet" : "--login";
            link.WorkingDirectory = Path.GetDirectoryName(exe);
            link.IconLocation = exe + ",0";
            link.Description = Description;
            link.Save();
        } finally {
            if (link != null) Marshal.FinalReleaseComObject(link);
            Marshal.FinalReleaseComObject(shell);
        }
    }

    static string Apply(string folder, string root, string exe, string expected, string mode) {
        if (!LocalFolder(folder) || !LocalFolder(Path.GetDirectoryName(exe))
            || !String.Equals(Path.GetDirectoryName(Path.GetDirectoryName(exe)), root, Paths)
            || !String.Equals(Path.GetFileName(exe), "Anima.exe", Paths) || !File.Exists(exe))
            return "unavailable";
        string file = Path.Combine(folder, "Anima.lnk");
        string state = Read(file, root, exe);
        if (mode == "read" || state == "foreign") return state;
        if (mode == "upgrade") {
            // An upgrade may only retarget an existing opt-in, never create one.
            if (state != "old_quiet" && state != "old_window") return state;
            mode = state.Substring(4);
        } else if (state != expected) return "stale";
        if (state == mode) return state;
        if (mode == "off") {
            File.Delete(file);
        } else {
            if (mode != "quiet" && mode != "window") return "unavailable";
            Directory.CreateDirectory(folder);
            // Stage outside the Startup folder so an interrupted write is never run.
            string staging = Path.Combine(Path.GetDirectoryName(folder), "Anima-" + Guid.NewGuid().ToString("N") + ".lnk");
            try {
                Write(staging, exe, mode);
                if (Read(staging, root, exe) != mode) return "unavailable";
                if (Read(file, root, exe) != state) return "stale";
                if (state == "off") File.Move(staging, file);
                else File.Replace(staging, file, null);
            } finally {
                if (File.Exists(staging)) File.Delete(staging);
            }
        }
        return Read(file, root, exe);
    }

    internal static string Exchange(string root, string exe, bool isolated, string expected, string mode) {
        try {
            using (var guard = new Mutex(false, @"Local\Anima-SignIn-Shortcut")) {
                try { if (!guard.WaitOne(1000)) return "unavailable"; }
                catch (AbandonedMutexException) { /* Re-read the shortcut under the recovered lock. */ }
                try { return Apply(StartupFolder(isolated), root, exe, expected, mode); }
                finally { guard.ReleaseMutex(); }
            }
        } catch (Exception) {
            // Folder policies and disabled WSH must not prevent Anima from running.
            return "unavailable";
        }
    }
}
