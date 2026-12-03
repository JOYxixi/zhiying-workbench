using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Management.Automation;
using System.Management.Automation.Runspaces;

// A native GUI host keeps the WPF window in a desktop application, without a console window.
internal static class ZhiyingBubble {
    [STAThread]
    private static int Main(string[] args) {
        try {
            string directory = AppDomain.CurrentDomain.BaseDirectory;
            InitialSessionState initial = InitialSessionState.CreateDefault();
            // Same process-only policy used by the existing installer; no system policy is changed.
            initial.ExecutionPolicy = Microsoft.PowerShell.ExecutionPolicy.Bypass;
            using (Runspace runspace = RunspaceFactory.CreateRunspace(initial)) {
                runspace.ApartmentState = ApartmentState.STA;
                runspace.ThreadOptions = PSThreadOptions.UseCurrentThread;
                runspace.Open();
                using (PowerShell shell = PowerShell.Create()) {
                    shell.Runspace = runspace;
                    shell.AddCommand(Path.Combine(directory, "bubble.ps1"));
                    if (!args.Contains("--quiet")) shell.AddParameter("ShowPanel");
                    if (args.Contains("--smoke-test")) shell.AddParameter("SmokeTest");
                    int stateIndex = Array.IndexOf(args, "--state-dir");
                    if (stateIndex >= 0 && stateIndex + 1 < args.Length) shell.AddParameter("StateDir", Path.GetFullPath(args[stateIndex + 1]));
#if UI_TEST
                    string[] fixture = File.ReadAllLines(Path.Combine(directory, "fixture.txt"));
                    shell.AddParameter("ServerUrl", fixture[0]).AddParameter("StateDir", fixture[1]);
#endif
                    shell.Invoke();
                    if (shell.Streams.Error.Count > 0) throw new Exception(String.Join(Environment.NewLine, shell.Streams.Error.Select(e => e.ToString())));
                }
            }
            return 0;
        } catch (Exception error) {
            try {
                string root = Directory.Exists(@"D:\") ? @"D:\织影工作台\悬浮球" : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zhiying", "FloatingNotice");
                Directory.CreateDirectory(root);
                File.WriteAllText(Path.Combine(root, "host-error.log"), error.ToString());
            } catch { }
            return 1;
        }
    }
}
