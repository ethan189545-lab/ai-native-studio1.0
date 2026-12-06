# Build a single Windows setup .exe that embeds the portable ZIP.
# Uses the .NET Framework C# compiler (ships with Windows), no external dependencies.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File packaging\build-exe.ps1
param(
  [string]$Version = '1.0.0'
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dist = Join-Path $root 'dist'
$zip = Join-Path $dist "AI-Native-Studio-$Version-win-x64.zip"
$exe = Join-Path $dist "AI-Native-Studio-$Version-Setup.exe"
$cs = Join-Path $dist 'setup-launcher.cs'

if (-not (Test-Path $zip)) {
  throw "Portable ZIP not found: $zip (run packaging\build-portable.ps1 first)"
}

$csc = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { throw "C# compiler not found: $csc" }

$source = @'
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;

class Program
{
    static int Main(string[] args)
    {
        string baseDir = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        if (string.IsNullOrEmpty(baseDir)) baseDir = Path.GetTempPath();
        string temp = Path.Combine(baseDir, "AI-Native-Studio-Setup-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(temp);
        try
        {
            string zip = Path.Combine(temp, "app.zip");
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.zip"))
            {
                if (s == null) { Console.WriteLine("Installer payload missing."); return 2; }
                using (FileStream f = File.Create(zip)) s.CopyTo(f);
            }

            Console.WriteLine("Extracting AI Native Studio...");
            RunPowerShell("-NoProfile -ExecutionPolicy Bypass -Command \"Expand-Archive -LiteralPath '" + zip + "' -DestinationPath '" + temp + "' -Force\"");

            string appDir = Path.Combine(temp, "AI-Native-Studio-1.0.0-win-x64");
            string ps1 = Path.Combine(appDir, "install.ps1");
            if (!File.Exists(ps1)) { Console.WriteLine("Installer files missing: " + ps1); return 2; }

            string installDir = Environment.GetEnvironmentVariable("ANS_INSTALL_DIR");
            string arguments = "-NoProfile -ExecutionPolicy Bypass -File \"" + ps1 + "\"";
            if (!string.IsNullOrEmpty(installDir))
                arguments += " -InstallDir \"" + installDir + "\" -NoShortcut -NoLaunch";

            Console.WriteLine("Starting AI Native Studio installer...");
            Process p = Process.Start(new ProcessStartInfo("powershell.exe", arguments));
            p.WaitForExit();
            Console.WriteLine("Setup finished. Exit code: " + p.ExitCode);
            return p.ExitCode;
        }
        catch (Exception ex)
        {
            Console.WriteLine("Setup failed: " + ex.Message);
            return 1;
        }
    }

    static void RunPowerShell(string arguments)
    {
        Process p = Process.Start(new ProcessStartInfo("powershell.exe", arguments));
        p.WaitForExit();
        if (p.ExitCode != 0) throw new Exception("PowerShell step failed: " + p.ExitCode);
    }
}
'@
[System.IO.File]::WriteAllText($cs, $source, (New-Object System.Text.UTF8Encoding($false)))

Write-Host '[1/2] Compiling setup launcher (csc) and embedding app.zip...'
if (Test-Path $exe) { Remove-Item $exe -Force }
& $csc /nologo /target:exe /out:"$exe" /resource:"$zip,app.zip" "$cs"
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $exe)) { throw 'csc compilation failed' }

$mb = [math]::Round((Get-Item $exe).Length / 1MB, 1)
Write-Host "[2/2] DONE: $exe ($mb MB)" -ForegroundColor Green
