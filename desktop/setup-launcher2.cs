using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;

// Thin launcher: all file writes happen in a PowerShell child process (works in
// restricted environments where unsigned EXEs cannot write files directly).
class Program
{
    static int Main(string[] args)
    {
        string exe = Assembly.GetExecutingAssembly().Location;
        string script;
        using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("bootstrap.ps1"))
        {
            if (s == null) { Console.WriteLine("ERROR: bootstrap script missing"); return 2; }
            using (StreamReader reader = new StreamReader(s)) script = reader.ReadToEnd();
        }

        var psi = new ProcessStartInfo("powershell.exe", "-NoProfile -ExecutionPolicy Bypass -Command -")
        {
            UseShellExecute = false,
            RedirectStandardInput = true,
            RedirectStandardOutput = false,
            RedirectStandardError = false,
        };
        psi.EnvironmentVariables["ANS_SETUP_EXE"] = exe;
        string installDir = Environment.GetEnvironmentVariable("ANS_INSTALL_DIR");
        if (!string.IsNullOrEmpty(installDir)) psi.EnvironmentVariables["ANS_INSTALL_DIR"] = installDir;
        string silent = Environment.GetEnvironmentVariable("ANS_SETUP_SILENT");
        if (!string.IsNullOrEmpty(silent)) psi.EnvironmentVariables["ANS_SETUP_SILENT"] = silent;

        Process p = Process.Start(psi);
        p.StandardInput.Write(script);
        p.StandardInput.Close();
        p.WaitForExit();
        Console.WriteLine("Setup finished. Exit code: " + p.ExitCode);
        return p.ExitCode;
    }
}
