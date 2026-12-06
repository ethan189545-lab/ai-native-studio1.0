using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using Microsoft.Win32;

class Program
{
    static string installDir;
    static string tempDir;

    static int Main(string[] args)
    {
        string overrideDir = Environment.GetEnvironmentVariable("ANS_INSTALL_DIR");
        installDir = string.IsNullOrEmpty(overrideDir)
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AI Native Studio")
            : overrideDir;
        tempDir = Path.Combine(Path.GetTempPath(), "ans-desktop-setup-" + Guid.NewGuid().ToString("N"));

        Console.WriteLine("==============================================");
        Console.WriteLine("  AI Native Studio - Desktop App Installer");
        Console.WriteLine("==============================================");
        Console.WriteLine("Install dir: " + installDir);

        try
        {
            Directory.CreateDirectory(tempDir);
            string payload = Path.Combine(tempDir, "payload.zip");
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.zip"))
            {
                if (s == null) { Console.WriteLine("ERROR: installer payload missing."); return 2; }
                using (FileStream f = File.Create(payload)) s.CopyTo(f);
            }

            Console.WriteLine("Extracting app files...");
            Directory.CreateDirectory(installDir);
            RunPowerShell("-NoProfile -ExecutionPolicy Bypass -Command \"Expand-Archive -LiteralPath '" + payload + "' -DestinationPath '" + installDir + "' -Force\"");

            string exePath = Path.Combine(installDir, "AI Native Studio.exe");
            if (!File.Exists(exePath)) { Console.WriteLine("ERROR: app executable not found: " + exePath); return 2; }

            // First-run .env in the Electron user-data dir
            string appData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "AI Native Studio");
            Directory.CreateDirectory(appData);
            string envFile = Path.Combine(appData, ".env");
            string exampleFile = Path.Combine(installDir, ".env.example");
            if (!File.Exists(envFile) && File.Exists(exampleFile))
            {
                File.Copy(exampleFile, envFile);
                Console.WriteLine("Created config: " + envFile);
            }

            WriteShortcuts(exePath);
            WriteUninstaller();
            WriteUninstallRegistry();

            Console.WriteLine("Install complete.");
            Console.WriteLine("Config file: " + envFile);
            if (Environment.GetEnvironmentVariable("ANS_SETUP_SILENT") == "1")
            {
                Console.WriteLine("Silent mode: app not launched.");
                return 0;
            }
            Console.WriteLine("Launching AI Native Studio...");
            Process.Start(new ProcessStartInfo(exePath) { WorkingDirectory = installDir });
            return 0;
        }
        catch (Exception ex)
        {
            Console.WriteLine("Install failed: " + ex.Message);
            Console.WriteLine("Press Enter to close...");
            try { Console.ReadLine(); } catch { }
            return 1;
        }
        finally
        {
            try { if (Directory.Exists(tempDir)) Directory.Delete(tempDir, true); } catch { }
        }
    }

    static void RunPowerShell(string arguments)
    {
        Process p = Process.Start(new ProcessStartInfo("powershell.exe", arguments) { UseShellExecute = false });
        p.WaitForExit();
        if (p.ExitCode != 0) throw new Exception("PowerShell step failed: " + p.ExitCode);
    }

    static void WriteShortcuts(string exePath)
    {
        string script = Path.Combine(tempDir, "mklinks.ps1");
        string startMenu = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "AI Native Studio.lnk");
        string desktop = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "AI Native Studio.lnk");
        string content =
            "$ws = New-Object -ComObject WScript.Shell\r\n" +
            "function MakeLink($path) {\r\n" +
            "  $s = $ws.CreateShortcut($path)\r\n" +
            "  $s.TargetPath = '" + Escape(exePath) + "'\r\n" +
            "  $s.WorkingDirectory = '" + Escape(installDir) + "'\r\n" +
            "  $s.Description = 'AI Native Studio'\r\n" +
            "  $s.IconLocation = '" + Escape(exePath) + ",0'\r\n" +
            "  $s.Save()\r\n" +
            "}\r\n" +
            "MakeLink('" + Escape(startMenu) + "')\r\n" +
            "MakeLink('" + Escape(desktop) + "')\r\n";
        File.WriteAllText(script, content);
        RunPowerShell("-NoProfile -ExecutionPolicy Bypass -File \"" + script + "\"");
        Console.WriteLine("Created desktop and Start Menu shortcuts.");
    }

    static void WriteUninstaller()
    {
        string uninstall = Path.Combine(installDir, "Uninstall AI Native Studio.cmd");
        string content =
            "@echo off\r\n" +
            "echo Uninstalling AI Native Studio...\r\n" +
            "powershell -NoProfile -ExecutionPolicy Bypass -Command \"Get-Process -Name 'AI Native Studio' -ErrorAction SilentlyContinue | Stop-Process -Force\"\r\n" +
            "del \"" + Environment.GetFolderPath(Environment.SpecialFolder.Programs) + "\\AI Native Studio.lnk\" 2>nul\r\n" +
            "del \"" + Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory) + "\\AI Native Studio.lnk\" 2>nul\r\n" +
            "reg delete \"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\AINativeStudio\" /f 2>nul\r\n" +
            "powershell -NoProfile -Command \"Start-Sleep -Seconds 1; Remove-Item -LiteralPath '" + Escape(installDir) + "' -Recurse -Force\"\r\n";
        File.WriteAllText(uninstall, content);
    }

    static void WriteUninstallRegistry()
    {
        try
        {
            string key = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\AINativeStudio";
            using (RegistryKey k = Registry.CurrentUser.CreateSubKey(key))
            {
                k.SetValue("DisplayName", "AI Native Studio");
                k.SetValue("DisplayVersion", "1.0.0");
                k.SetValue("Publisher", "AI Native Studio");
                k.SetValue("InstallLocation", installDir);
                k.SetValue("UninstallString", "cmd.exe /c \"\"" + Path.Combine(installDir, "Uninstall AI Native Studio.cmd") + "\"\"");
                k.SetValue("NoModify", 1, RegistryValueKind.DWord);
                k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
        }
        catch { /* registry is optional */ }
    }

    static string Escape(string value)
    {
        return value.Replace("'", "''");
    }
}
