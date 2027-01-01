using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows.Forms;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        string baseDir = AppDomain.CurrentDomain.BaseDirectory;
        string electronExe = Path.Combine(baseDir, "node_modules", "electron", "dist", "electron.exe");
        string mainJs = Path.Combine(baseDir, "src", "main", "main.js");

        if (!File.Exists(electronExe) || !File.Exists(mainJs))
        {
            MessageBox.Show(
                "EdgePDF Reader runtime files were not found in:\n" + baseDir,
                "EdgePDF Reader",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error
            );
            return 1;
        }

        var sb = new StringBuilder();
        sb.Append('"').Append(baseDir.TrimEnd('\\')).Append('"');
        foreach (string arg in args)
        {
            if (string.IsNullOrWhiteSpace(arg)) continue;
            sb.Append(' ').Append('"').Append(arg.Replace("\"", "\\\"")).Append('"');
        }

        var startInfo = new ProcessStartInfo
        {
            FileName = electronExe,
            Arguments = sb.ToString(),
            WorkingDirectory = baseDir,
            UseShellExecute = false,
            CreateNoWindow = true,
        };

        try
        {
            Process.Start(startInfo);
            return 0;
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                "Failed to launch EdgePDF Reader:\n" + ex.Message,
                "EdgePDF Reader",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error
            );
            return 1;
        }
    }
}
