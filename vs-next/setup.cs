// VS Next setup launcher: unpacks the embedded payload.zip (install.ps1, uninstall.ps1, vs-next.vsix)
// to a temp folder, runs install.ps1 in this console, then cleans up. Built by build-release.ps1 with csc.exe.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;

class Setup
{
    static int Main()
    {
        string dir = Path.Combine(Path.GetTempPath(), "vs-next-setup-" + Guid.NewGuid().ToString("N"));
        int code = 1;
        try
        {
            Directory.CreateDirectory(dir);
            string zip = Path.Combine(dir, "payload.zip");
            using (Stream src = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
            using (FileStream dst = File.Create(zip))
                src.CopyTo(dst);
            ZipFile.ExtractToDirectory(zip, dir);
            File.Delete(zip);

            var psi = new ProcessStartInfo("powershell.exe",
                "-NoProfile -ExecutionPolicy Bypass -File \"" + Path.Combine(dir, "install.ps1") + "\"")
            { UseShellExecute = false, WorkingDirectory = dir };
            using (Process p = Process.Start(psi))
            {
                p.WaitForExit();
                code = p.ExitCode;
            }
        }
        catch (Exception e)
        {
            Console.WriteLine("[FAIL] Setup: " + e.Message);
        }
        finally
        {
            try { Directory.Delete(dir, true); }
            catch (Exception e) { Console.WriteLine("(could not remove " + dir + ": " + e.Message + ")"); }
        }
        if (!Console.IsInputRedirected)
        {
            Console.WriteLine();
            Console.WriteLine("Press Enter to close.");
            Console.ReadLine();
        }
        return code;
    }
}
