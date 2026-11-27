using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace ChromeLiveAutoSetup
{
    internal sealed class HealthStatus
    {
        public bool DaemonReachable;
        public int HttpStatusCode;
        public bool ExtensionConnected;
        public int DaemonPid;
        public string ExtensionVersion = "";
        public string ErrorMessage = "";
    }

    internal sealed class EnvSnapshot
    {
        public string NodePath = "";
        public string NodeVersion = "";
        public int NodeMajor;
        public bool NodeOk;

        public string GitPath = "";
        public string GitVersion = "";
        public bool GitOk;

        public string RepoDir = "";
        public bool RepoExists;
        public string ExtensionDir = "";
        public bool ExtensionDirExists;
        public string PluginDir = "";
        public bool PluginExists;
        public string AuthTokenPath = "";
        public bool AuthTokenExists;

        public HealthStatus Health = new HealthStatus();
    }

    internal static class NativeMethods
    {
        [DllImport("user32.dll")]
        internal static extern bool SetProcessDPIAware();

        [DllImport("kernel32.dll", SetLastError = true)]
        internal static extern bool AttachConsole(int dwProcessId);

        internal const int ATTACH_PARENT_PROCESS = -1;
    }

    internal static class Program
    {
        internal const string RepoCloneUrl = "https://github.com/CHANPAJN/chrome-live-for-antigravity.git";
        internal const int DefaultPort = 28196;

        [STAThread]
        private static int Main(string[] args)
        {
            string checkOutFile = null;
            bool isCheckMode = false;

            if (args != null)
            {
                for (int i = 0; i < args.Length; i++)
                {
                    string arg = args[i] ?? "";
                    if (string.Equals(arg, "--check", StringComparison.OrdinalIgnoreCase))
                    {
                        isCheckMode = true;
                        if (i + 1 < args.Length && !(args[i + 1] ?? "").StartsWith("--", StringComparison.Ordinal))
                        {
                            checkOutFile = args[i + 1];
                            i++;
                        }
                    }
                    else if (arg.StartsWith("--check=", StringComparison.OrdinalIgnoreCase))
                    {
                        isCheckMode = true;
                        checkOutFile = arg.Substring("--check=".Length).Trim('"');
                    }
                }
            }

            if (isCheckMode)
            {
                return RunCheckCli(checkOutFile);
            }

            try
            {
                NativeMethods.SetProcessDPIAware();
            }
            catch
            {
                // Best-effort DPI awareness on older systems
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm());
            return 0;
        }

        private static int RunCheckCli(string outFile)
        {
            EnvSnapshot snap = Diagnostics.CollectEnvironment();
            string json = Diagnostics.ToJson(snap);

            if (!string.IsNullOrEmpty(outFile))
            {
                string fullOut = Path.GetFullPath(outFile);
                string dir = Path.GetDirectoryName(fullOut);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
                {
                    Directory.CreateDirectory(dir);
                }
                File.WriteAllText(fullOut, json + Environment.NewLine, new UTF8Encoding(false));
            }

            try
            {
                NativeMethods.AttachConsole(NativeMethods.ATTACH_PARENT_PROCESS);
                Console.OutputEncoding = Encoding.UTF8;
                Console.WriteLine(json);
            }
            catch
            {
                // No parent console attached (expected when invoked as GUI/detached)
            }

            if (snap.Health.ExtensionConnected)
            {
                return 0;
            }
            if (snap.Health.DaemonReachable)
            {
                return 2;
            }
            return 3;
        }
    }

    internal static class Diagnostics
    {
        internal static string GetUserProfile()
        {
            string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            if (string.IsNullOrEmpty(home))
            {
                home = Environment.GetEnvironmentVariable("USERPROFILE") ?? "";
            }
            return home;
        }

        internal static string GetRepoDir()
        {
            return Path.Combine(GetUserProfile(), ".gemini", "antigravity", "tools", "chrome-live-for-antigravity");
        }

        internal static string GetExtensionDir()
        {
            return Path.Combine(GetRepoDir(), "extension");
        }

        internal static string GetPluginDir()
        {
            return Path.Combine(GetUserProfile(), ".gemini", "config", "plugins", "chrome-live-for-antigravity");
        }

        internal static string GetStateDir()
        {
            string overrideDir = Environment.GetEnvironmentVariable("CHROME_LIVE_HOME");
            if (!string.IsNullOrEmpty(overrideDir))
            {
                return Path.GetFullPath(overrideDir.Trim());
            }
            return Path.Combine(GetUserProfile(), ".chrome-live-antigravity");
        }

        internal static string GetAuthTokenPath()
        {
            return Path.Combine(GetStateDir(), "auth.token");
        }

        internal static int GetConfiguredPort()
        {
            string raw = Environment.GetEnvironmentVariable("CHROME_LIVE_PORT");
            int parsed;
            if (!string.IsNullOrEmpty(raw) && int.TryParse(raw.Trim(), out parsed) && parsed > 0 && parsed <= 65535)
            {
                return parsed;
            }
            return Program.DefaultPort;
        }

        internal static void RefreshProcessPathFromRegistry()
        {
            try
            {
                string machinePath = Environment.GetEnvironmentVariable("Path", EnvironmentVariableTarget.Machine) ?? "";
                string userPath = Environment.GetEnvironmentVariable("Path", EnvironmentVariableTarget.User) ?? "";
                string currentPath = Environment.GetEnvironmentVariable("Path", EnvironmentVariableTarget.Process) ?? "";
                string combined = string.Join(";", new string[] { currentPath, userPath, machinePath });
                Environment.SetEnvironmentVariable("Path", combined, EnvironmentVariableTarget.Process);
            }
            catch
            {
                // Ignore registry read issues
            }
        }

        internal static string FindExecutable(string exeName, string[] fallbackPaths)
        {
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            string[] dirs = pathEnv.Split(new char[] { ';' }, StringSplitOptions.RemoveEmptyEntries);
            for (int i = 0; i < dirs.Length; i++)
            {
                try
                {
                    string cleanDir = dirs[i].Trim().Trim('"');
                    if (string.IsNullOrEmpty(cleanDir)) continue;
                    string candidate = Path.Combine(cleanDir, exeName);
                    if (File.Exists(candidate))
                    {
                        return candidate;
                    }
                }
                catch
                {
                    // Skip malformed PATH segments
                }
            }

            if (fallbackPaths != null)
            {
                for (int i = 0; i < fallbackPaths.Length; i++)
                {
                    string candidate = fallbackPaths[i];
                    if (!string.IsNullOrEmpty(candidate) && File.Exists(candidate))
                    {
                        return candidate;
                    }
                }
            }
            return "";
        }

        internal static string FindNodeExecutable()
        {
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return FindExecutable("node.exe", new string[]
            {
                Path.Combine(pf, "nodejs", "node.exe"),
                Path.Combine(pf86, "nodejs", "node.exe"),
                Path.Combine(localAppData, "Programs", "nodejs", "node.exe")
            });
        }

        internal static string FindGitExecutable()
        {
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return FindExecutable("git.exe", new string[]
            {
                Path.Combine(pf, "Git", "cmd", "git.exe"),
                Path.Combine(pf, "Git", "bin", "git.exe"),
                Path.Combine(pf86, "Git", "cmd", "git.exe"),
                Path.Combine(localAppData, "Programs", "Git", "cmd", "git.exe")
            });
        }

        internal static string FindWingetExecutable()
        {
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return FindExecutable("winget.exe", new string[]
            {
                Path.Combine(localAppData, "Microsoft", "WindowsApps", "winget.exe")
            });
        }

        internal static string FindBrowserExecutable(string exeName, string[] candidatePaths)
        {
            string fromReg = ReadAppPathRegistry(exeName);
            if (!string.IsNullOrEmpty(fromReg) && File.Exists(fromReg))
            {
                return fromReg;
            }
            return FindExecutable(exeName, candidatePaths);
        }

        private static string ReadAppPathRegistry(string exeName)
        {
            string subKey = @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\" + exeName;
            RegistryKey[] roots = new RegistryKey[] { Registry.CurrentUser, Registry.LocalMachine };
            for (int i = 0; i < roots.Length; i++)
            {
                try
                {
                    using (RegistryKey key = roots[i].OpenSubKey(subKey))
                    {
                        if (key != null)
                        {
                            object val = key.GetValue(null);
                            if (val != null)
                            {
                                string path = val.ToString().Trim().Trim('"');
                                if (File.Exists(path))
                                {
                                    return path;
                                }
                            }
                        }
                    }
                }
                catch
                {
                    // Ignore inaccessible registry hive
                }
            }
            return "";
        }

        internal static string FindChromeExecutable()
        {
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return FindBrowserExecutable("chrome.exe", new string[]
            {
                Path.Combine(pf, "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(pf86, "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(localAppData, "Google", "Chrome", "Application", "chrome.exe")
            });
        }

        internal static string FindEdgeExecutable()
        {
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return FindBrowserExecutable("msedge.exe", new string[]
            {
                Path.Combine(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(localAppData, "Microsoft", "Edge", "Application", "msedge.exe")
            });
        }

        internal static string RunQuickCapture(string exePath, string arguments, int timeoutMs)
        {
            if (string.IsNullOrEmpty(exePath)) return "";
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = exePath;
                psi.Arguments = arguments;
                psi.UseShellExecute = false;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.CreateNoWindow = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;

                using (Process proc = Process.Start(psi))
                {
                    if (proc == null) return "";
                    string stdout = proc.StandardOutput.ReadToEnd();
                    string stderr = proc.StandardError.ReadToEnd();
                    proc.WaitForExit(timeoutMs);
                    if (proc.ExitCode == 0)
                    {
                        string text = (stdout ?? "").Trim();
                        if (string.IsNullOrEmpty(text)) text = (stderr ?? "").Trim();
                        return text;
                    }
                }
            }
            catch
            {
                // Treat failure as empty output
            }
            return "";
        }

        internal static EnvSnapshot CollectEnvironment()
        {
            EnvSnapshot snap = new EnvSnapshot();
            snap.RepoDir = GetRepoDir();
            snap.ExtensionDir = GetExtensionDir();
            snap.PluginDir = GetPluginDir();
            snap.AuthTokenPath = GetAuthTokenPath();

            snap.RepoExists = File.Exists(Path.Combine(snap.RepoDir, "bin", "chrome-live.mjs"));
            snap.ExtensionDirExists = File.Exists(Path.Combine(snap.ExtensionDir, "manifest.json"));
            snap.PluginExists = Directory.Exists(snap.PluginDir);
            snap.AuthTokenExists = File.Exists(snap.AuthTokenPath);

            snap.NodePath = FindNodeExecutable();
            if (!string.IsNullOrEmpty(snap.NodePath))
            {
                snap.NodeVersion = RunQuickCapture(snap.NodePath, "-v", 3000);
                Match m = Regex.Match(snap.NodeVersion ?? "", @"v?(\d+)\.");
                int major;
                if (m.Success && int.TryParse(m.Groups[1].Value, out major))
                {
                    snap.NodeMajor = major;
                    snap.NodeOk = major >= 20;
                }
            }

            snap.GitPath = FindGitExecutable();
            if (!string.IsNullOrEmpty(snap.GitPath))
            {
                snap.GitVersion = RunQuickCapture(snap.GitPath, "--version", 3000);
                snap.GitOk = !string.IsNullOrEmpty(snap.GitVersion);
            }

            snap.Health = ProbeDaemonHealth();
            return snap;
        }

        private static string ReadAuthToken()
        {
            string envTok = Environment.GetEnvironmentVariable("CHROME_LIVE_TOKEN");
            if (!string.IsNullOrEmpty(envTok) && envTok.Trim().Length >= 16)
            {
                return envTok.Trim();
            }

            string tokenPath = GetAuthTokenPath();
            if (File.Exists(tokenPath))
            {
                try
                {
                    string raw = File.ReadAllText(tokenPath, Encoding.UTF8).Trim();
                    if (raw.Length >= 16)
                    {
                        return raw;
                    }
                }
                catch
                {
                    // Ignore read lock/permission errors
                }
            }
            return "";
        }

        private static string BytesToLowerHex(byte[] data)
        {
            StringBuilder sb = new StringBuilder(data.Length * 2);
            for (int i = 0; i < data.Length; i++)
            {
                sb.Append(data[i].ToString("x2"));
            }
            return sb.ToString();
        }

        private static string ComputeHmacSha256Hex(string secret, string payload)
        {
            byte[] keyBytes = Encoding.UTF8.GetBytes(secret ?? "");
            byte[] dataBytes = Encoding.UTF8.GetBytes(payload ?? "");
            using (HMACSHA256 hmac = new HMACSHA256(keyBytes))
            {
                return BytesToLowerHex(hmac.ComputeHash(dataBytes));
            }
        }

        private static string ComputeSha256Hex(byte[] data)
        {
            using (SHA256 sha = SHA256.Create())
            {
                return BytesToLowerHex(sha.ComputeHash(data ?? new byte[0]));
            }
        }

        internal static HealthStatus ProbeDaemonHealth()
        {
            HealthStatus status = new HealthStatus();
            int port = GetConfiguredPort();
            string routePath = "/api/health";
            string url = string.Format("http://127.0.0.1:{0}{1}", port, routePath);
            string token = ReadAuthToken();

            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "GET";
                req.Timeout = 1500;
                req.ReadWriteTimeout = 1500;
                req.KeepAlive = false;
                req.Proxy = null;

                if (!string.IsNullOrEmpty(token))
                {
                    long unixMs = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
                    string ts = unixMs.ToString();
                    string nonce = Guid.NewGuid().ToString("N").ToLowerInvariant();
                    string emptyBodySha = ComputeSha256Hex(new byte[0]);
                    string hdrCanonical = string.Format("[\"chrome-live:http-hdr:v2\",\"GET\",\"{0}\",\"{1}\",\"{2}\",0]", routePath, ts, nonce);
                    string reqCanonical = string.Format("[\"chrome-live:http-req:v2\",\"GET\",\"{0}\",\"{1}\",\"{2}\",\"{3}\"]", routePath, ts, nonce, emptyBodySha);

                    req.Headers["X-Chrome-Live-Ts"] = ts;
                    req.Headers["X-Chrome-Live-Nonce"] = nonce;
                    req.Headers["X-Chrome-Live-Hdr-Sig"] = ComputeHmacSha256Hex(token, hdrCanonical);
                    req.Headers["X-Chrome-Live-Sig"] = ComputeHmacSha256Hex(token, reqCanonical);
                }

                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    status.HttpStatusCode = (int)resp.StatusCode;
                    status.DaemonReachable = true;
                    using (Stream stream = resp.GetResponseStream())
                    {
                        if (stream != null)
                        {
                            using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
                            {
                                string body = reader.ReadToEnd();
                                ParseHealthJson(body, status);
                            }
                        }
                    }
                }
            }
            catch (WebException wex)
            {
                HttpWebResponse errResp = wex.Response as HttpWebResponse;
                if (errResp != null)
                {
                    status.DaemonReachable = true;
                    status.HttpStatusCode = (int)errResp.StatusCode;
                    status.ErrorMessage = string.Format("HTTP {0} ({1})", (int)errResp.StatusCode, errResp.StatusDescription);
                    errResp.Close();
                }
                else
                {
                    status.DaemonReachable = false;
                    status.ErrorMessage = wex.Message;
                }
            }
            catch (Exception ex)
            {
                status.DaemonReachable = false;
                status.ErrorMessage = ex.Message;
            }

            return status;
        }

        private static void ParseHealthJson(string json, HealthStatus status)
        {
            if (string.IsNullOrEmpty(json)) return;

            Match connMatch = Regex.Match(json, "\"extensionConnected\"\\s*:\\s*(true|false)", RegexOptions.IgnoreCase);
            if (connMatch.Success)
            {
                status.ExtensionConnected = string.Equals(connMatch.Groups[1].Value, "true", StringComparison.OrdinalIgnoreCase);
            }

            Match pidMatch = Regex.Match(json, "\"daemonPid\"\\s*:\\s*(\\d+)");
            int pid;
            if (pidMatch.Success && int.TryParse(pidMatch.Groups[1].Value, out pid))
            {
                status.DaemonPid = pid;
            }

            Match verMatch = Regex.Match(json, "\"extensionVersion\"\\s*:\\s*\"([^\"]*)\"");
            if (verMatch.Success)
            {
                status.ExtensionVersion = verMatch.Groups[1].Value;
            }
        }

        private static string JsonEscape(string value)
        {
            if (value == null) return "";
            StringBuilder sb = new StringBuilder(value.Length + 8);
            for (int i = 0; i < value.Length; i++)
            {
                char ch = value[i];
                switch (ch)
                {
                    case '\\': sb.Append("\\\\"); break;
                    case '"': sb.Append("\\\""); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (ch < 32)
                        {
                            sb.AppendFormat("\\u{0:x4}", (int)ch);
                        }
                        else
                        {
                            sb.Append(ch);
                        }
                        break;
                }
            }
            return sb.ToString();
        }

        internal static string ToJson(EnvSnapshot snap)
        {
            StringBuilder sb = new StringBuilder();
            sb.Append("{\n");
            sb.AppendFormat("  \"port\": {0},\n", GetConfiguredPort());
            sb.AppendFormat("  \"nodeOk\": {0},\n", snap.NodeOk ? "true" : "false");
            sb.AppendFormat("  \"nodeVersion\": \"{0}\",\n", JsonEscape(snap.NodeVersion));
            sb.AppendFormat("  \"nodePath\": \"{0}\",\n", JsonEscape(snap.NodePath));
            sb.AppendFormat("  \"gitOk\": {0},\n", snap.GitOk ? "true" : "false");
            sb.AppendFormat("  \"gitVersion\": \"{0}\",\n", JsonEscape(snap.GitVersion));
            sb.AppendFormat("  \"gitPath\": \"{0}\",\n", JsonEscape(snap.GitPath));
            sb.AppendFormat("  \"repoDir\": \"{0}\",\n", JsonEscape(snap.RepoDir));
            sb.AppendFormat("  \"repoExists\": {0},\n", snap.RepoExists ? "true" : "false");
            sb.AppendFormat("  \"extensionDir\": \"{0}\",\n", JsonEscape(snap.ExtensionDir));
            sb.AppendFormat("  \"extensionDirExists\": {0},\n", snap.ExtensionDirExists ? "true" : "false");
            sb.AppendFormat("  \"pluginDir\": \"{0}\",\n", JsonEscape(snap.PluginDir));
            sb.AppendFormat("  \"pluginExists\": {0},\n", snap.PluginExists ? "true" : "false");
            sb.AppendFormat("  \"authTokenExists\": {0},\n", snap.AuthTokenExists ? "true" : "false");
            sb.AppendFormat("  \"daemonReachable\": {0},\n", snap.Health.DaemonReachable ? "true" : "false");
            sb.AppendFormat("  \"httpStatusCode\": {0},\n", snap.Health.HttpStatusCode);
            sb.AppendFormat("  \"daemonPid\": {0},\n", snap.Health.DaemonPid);
            sb.AppendFormat("  \"extensionConnected\": {0},\n", snap.Health.ExtensionConnected ? "true" : "false");
            sb.AppendFormat("  \"extensionVersion\": \"{0}\",\n", JsonEscape(snap.Health.ExtensionVersion));
            sb.AppendFormat("  \"error\": \"{0}\"\n", JsonEscape(snap.Health.ErrorMessage));
            sb.Append("}");
            return sb.ToString();
        }
    }

    internal sealed class BorderPanel : Panel
    {
        public Color BorderColor = Color.FromArgb(203, 213, 225);

        public BorderPanel()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            using (Pen pen = new Pen(BorderColor, 1f))
            {
                e.Graphics.DrawRectangle(pen, 0, 0, Width - 1, Height - 1);
            }
        }
    }

    internal sealed class MainForm : Form
    {
        private CheckBox chkTopMost;
        private Label lblNodeStatus;
        private Label lblGitStatus;
        private Label lblRepoStatus;
        private Label lblDaemonStatus;

        private Button btnAutoSetup;
        private Button btnInstallDeps;
        private Button btnRefreshCheck;
        private Button btnStartDaemon;

        private TextBox txtExtPath;
        private Button btnCopyPath;
        private Button btnOpenChrome;
        private Button btnOpenEdge;
        private Button btnOpenExtFolder;

        private TextBox txtLog;
        private BorderPanel pnlLiveBanner;
        private Label lblLiveBanner;

        private System.Windows.Forms.Timer pollTimer;
        private int pollInFlight;
        private bool taskRunning;
        private bool userToggledTopMost;
        private bool? lastConnectedState;
        private bool autoCopiedOnce;
        private EnvSnapshot latestEnv = new EnvSnapshot();

        public MainForm()
        {
            InitializeUi();
        }

        private void InitializeUi()
        {
            Text = "Chrome Live 一键安装与连接向导 (Antigravity)";
            ClientSize = new Size(620, 560);
            MinimumSize = new Size(620, 560);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(248, 250, 252);
            Font = new Font("Microsoft YaHei UI", 9f, FontStyle.Regular, GraphicsUnit.Point);
            AutoScaleMode = AutoScaleMode.Font;

            Label lblTitle = new Label();
            lblTitle.Text = "Chrome Live 一键安装与连接向导";
            lblTitle.Font = new Font("Microsoft YaHei UI", 12.5f, FontStyle.Bold, GraphicsUnit.Point);
            lblTitle.ForeColor = Color.FromArgb(15, 23, 42);
            lblTitle.Location = new Point(16, 12);
            lblTitle.Size = new Size(440, 26);

            Label lblSubtitle = new Label();
            lblSubtitle.Text = "自动装载运行环境并引导完成 Chrome 扩展安全加载（零系统篡改）";
            lblSubtitle.Font = new Font("Microsoft YaHei UI", 8.5f, FontStyle.Regular, GraphicsUnit.Point);
            lblSubtitle.ForeColor = Color.FromArgb(71, 85, 105);
            lblSubtitle.Location = new Point(16, 39);
            lblSubtitle.Size = new Size(460, 18);

            chkTopMost = new CheckBox();
            chkTopMost.Text = "窗口置顶";
            chkTopMost.Location = new Point(512, 16);
            chkTopMost.Size = new Size(92, 22);
            chkTopMost.Anchor = AnchorStyles.Top | AnchorStyles.Right;
            chkTopMost.ForeColor = Color.FromArgb(30, 41, 59);
            chkTopMost.CheckedChanged += delegate
            {
                TopMost = chkTopMost.Checked;
            };
            chkTopMost.Click += delegate
            {
                userToggledTopMost = true;
            };

            // Step 1 Card
            BorderPanel card1 = new BorderPanel();
            card1.Location = new Point(16, 65);
            card1.Size = new Size(588, 118);
            card1.BackColor = Color.White;
            card1.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;

            Label lblStep1Title = new Label();
            lblStep1Title.Text = "Step 1 · 环境检测与前置装载";
            lblStep1Title.Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold, GraphicsUnit.Point);
            lblStep1Title.ForeColor = Color.FromArgb(30, 41, 59);
            lblStep1Title.Location = new Point(12, 8);
            lblStep1Title.Size = new Size(320, 20);

            lblNodeStatus = CreateStatusLabel(12, 32, 278);
            lblGitStatus = CreateStatusLabel(298, 32, 278);
            lblRepoStatus = CreateStatusLabel(12, 54, 278);
            lblDaemonStatus = CreateStatusLabel(298, 54, 278);

            btnAutoSetup = CreateActionButton("一键自动装载", 12, 80, 146, 29, Color.FromArgb(37, 99, 235), Color.White);
            btnAutoSetup.Click += delegate { StartAutoSetupPipeline(); };

            btnInstallDeps = CreateActionButton("winget 安装缺失环境", 166, 80, 174, 29, Color.FromArgb(217, 119, 6), Color.White);
            btnInstallDeps.Enabled = false;
            btnInstallDeps.Click += delegate { StartInstallDependencies(); };

            btnRefreshCheck = CreateActionButton("重新检测", 348, 80, 96, 29, Color.FromArgb(241, 245, 249), Color.FromArgb(30, 41, 59));
            btnRefreshCheck.Click += delegate { RefreshEnvironmentAsync(true); };

            btnStartDaemon = CreateActionButton("启动守护进程", 452, 80, 124, 29, Color.FromArgb(15, 118, 110), Color.White);
            btnStartDaemon.Click += delegate { StartDaemonOnlyAsync(); };

            card1.Controls.AddRange(new Control[]
            {
                lblStep1Title, lblNodeStatus, lblGitStatus, lblRepoStatus, lblDaemonStatus,
                btnAutoSetup, btnInstallDeps, btnRefreshCheck, btnStartDaemon
            });

            // Step 2 Card
            BorderPanel card2 = new BorderPanel();
            card2.Location = new Point(16, 191);
            card2.Size = new Size(588, 160);
            card2.BackColor = Color.White;
            card2.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;

            Label lblStep2Title = new Label();
            lblStep2Title.Text = "Step 2 · 合规人工交接（3 秒加载扩展，绝不篡改 Chrome 安全配置）";
            lblStep2Title.Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold, GraphicsUnit.Point);
            lblStep2Title.ForeColor = Color.FromArgb(30, 41, 59);
            lblStep2Title.Location = new Point(12, 8);
            lblStep2Title.Size = new Size(564, 20);

            Label lblSteps = new Label();
            lblSteps.Text =
                "1. 点击下方打开扩展页，开启页面右上角「开发者模式」\r\n" +
                "2. 点「加载已解压的扩展程序」→ 地址栏按 Ctrl+V 回车 → 点「选择文件夹」（或直接拖入打开的 extension 文件夹）\r\n" +
                "3. 等待底部状态灯自动变为绿色，即可关闭本窗口回到 Antigravity 使用";
            lblSteps.Font = new Font("Microsoft YaHei UI", 8.5f, FontStyle.Regular, GraphicsUnit.Point);
            lblSteps.ForeColor = Color.FromArgb(51, 65, 85);
            lblSteps.Location = new Point(12, 31);
            lblSteps.Size = new Size(564, 54);

            txtExtPath = new TextBox();
            txtExtPath.ReadOnly = true;
            txtExtPath.BackColor = Color.FromArgb(248, 250, 252);
            txtExtPath.ForeColor = Color.FromArgb(30, 41, 59);
            txtExtPath.BorderStyle = BorderStyle.FixedSingle;
            txtExtPath.Location = new Point(12, 90);
            txtExtPath.Size = new Size(432, 23);
            txtExtPath.Text = Diagnostics.GetExtensionDir();

            btnCopyPath = CreateActionButton("复制 extension 路径", 452, 89, 124, 25, Color.FromArgb(241, 245, 249), Color.FromArgb(30, 41, 59));
            btnCopyPath.Click += delegate { CopyExtensionPathToClipboard(true); };

            btnOpenChrome = CreateActionButton("打开 Chrome 扩展页", 12, 121, 162, 29, Color.FromArgb(29, 78, 216), Color.White);
            btnOpenChrome.Click += delegate { OpenBrowserExtensionsPage(false); };

            btnOpenEdge = CreateActionButton("打开 Edge 扩展页", 182, 121, 150, 29, Color.FromArgb(3, 105, 161), Color.White);
            btnOpenEdge.Click += delegate { OpenBrowserExtensionsPage(true); };

            btnOpenExtFolder = CreateActionButton("打开 extension 文件夹（可直接拖入）", 340, 121, 236, 29, Color.FromArgb(51, 65, 85), Color.White);
            btnOpenExtFolder.Click += delegate { OpenExtensionFolder(); };

            card2.Controls.AddRange(new Control[]
            {
                lblStep2Title, lblSteps, txtExtPath, btnCopyPath,
                btnOpenChrome, btnOpenEdge, btnOpenExtFolder
            });

            // Live Log Box
            txtLog = new TextBox();
            txtLog.Multiline = true;
            txtLog.ReadOnly = true;
            txtLog.ScrollBars = ScrollBars.Vertical;
            txtLog.BackColor = Color.FromArgb(15, 23, 42);
            txtLog.ForeColor = Color.FromArgb(226, 232, 240);
            txtLog.BorderStyle = BorderStyle.FixedSingle;
            txtLog.Font = new Font("Microsoft YaHei UI", 8.5f, FontStyle.Regular, GraphicsUnit.Point);
            txtLog.Location = new Point(16, 359);
            txtLog.Size = new Size(588, 126);
            txtLog.Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;

            // Step 3 Live Banner
            pnlLiveBanner = new BorderPanel();
            pnlLiveBanner.Location = new Point(16, 493);
            pnlLiveBanner.Size = new Size(588, 53);
            pnlLiveBanner.BackColor = Color.FromArgb(241, 245, 249);
            pnlLiveBanner.BorderColor = Color.FromArgb(203, 213, 225);
            pnlLiveBanner.Anchor = AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;

            lblLiveBanner = new Label();
            lblLiveBanner.Text = "⏳ Step 3 · 正在检测 Chrome Live 连通状态...";
            lblLiveBanner.Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold, GraphicsUnit.Point);
            lblLiveBanner.ForeColor = Color.FromArgb(71, 85, 105);
            lblLiveBanner.TextAlign = ContentAlignment.MiddleLeft;
            lblLiveBanner.Location = new Point(14, 6);
            lblLiveBanner.Size = new Size(560, 41);
            lblLiveBanner.Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;
            pnlLiveBanner.Controls.Add(lblLiveBanner);

            Controls.AddRange(new Control[]
            {
                lblTitle, lblSubtitle, chkTopMost,
                card1, card2, txtLog, pnlLiveBanner
            });

            pollTimer = new System.Windows.Forms.Timer();
            pollTimer.Interval = 1500;
            pollTimer.Tick += delegate { PollHealthAsync(); };

            Shown += delegate
            {
                AppendLog("[初始化] 正在检测本机 Node.js、Git、仓库与守护进程状态...");
                RefreshEnvironmentAsync(true);
                pollTimer.Start();
            };

            FormClosing += delegate
            {
                if (pollTimer != null)
                {
                    pollTimer.Stop();
                }
            };
        }

        private static Label CreateStatusLabel(int x, int y, int width)
        {
            Label lbl = new Label();
            lbl.Location = new Point(x, y);
            lbl.Size = new Size(width, 18);
            lbl.ForeColor = Color.FromArgb(71, 85, 105);
            lbl.Text = "检测中...";
            return lbl;
        }

        private static Button CreateActionButton(string text, int x, int y, int w, int h, Color back, Color fore)
        {
            Button btn = new Button();
            btn.Text = text;
            btn.Location = new Point(x, y);
            btn.Size = new Size(w, h);
            btn.FlatStyle = FlatStyle.Flat;
            btn.FlatAppearance.BorderSize = 1;
            btn.FlatAppearance.BorderColor = Color.FromArgb(203, 213, 225);
            btn.BackColor = back;
            btn.ForeColor = fore;
            btn.Cursor = Cursors.Hand;
            return btn;
        }

        private void AppendLog(string line)
        {
            if (IsDisposed) return;
            if (InvokeRequired)
            {
                BeginInvoke(new Action<string>(AppendLog), line);
                return;
            }
            string stamped = string.Format("[{0}] {1}", DateTime.Now.ToString("HH:mm:ss"), line);
            if (txtLog.TextLength > 0)
            {
                txtLog.AppendText(Environment.NewLine + stamped);
            }
            else
            {
                txtLog.AppendText(stamped);
            }
            txtLog.SelectionStart = txtLog.TextLength;
            txtLog.ScrollToCaret();
        }

        private void SetTaskRunning(bool running)
        {
            if (InvokeRequired)
            {
                BeginInvoke(new Action<bool>(SetTaskRunning), running);
                return;
            }
            taskRunning = running;
            btnAutoSetup.Enabled = !running;
            btnRefreshCheck.Enabled = !running;
            btnStartDaemon.Enabled = !running;
            btnInstallDeps.Enabled = !running && (!latestEnv.NodeOk || !latestEnv.GitOk);
        }

        private void RefreshEnvironmentAsync(bool logSummary)
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                Diagnostics.RefreshProcessPathFromRegistry();
                EnvSnapshot snap = Diagnostics.CollectEnvironment();
                if (!IsDisposed)
                {
                    BeginInvoke(new Action(delegate
                    {
                        ApplyEnvironmentSnapshot(snap, logSummary);
                    }));
                }
            });
        }

        private void ApplyEnvironmentSnapshot(EnvSnapshot snap, bool logSummary)
        {
            latestEnv = snap;
            txtExtPath.Text = snap.ExtensionDir;

            if (snap.NodeOk)
            {
                lblNodeStatus.Text = string.Format("● Node.js: {0} (符合 >= 20)", snap.NodeVersion);
                lblNodeStatus.ForeColor = Color.FromArgb(21, 128, 61);
            }
            else if (!string.IsNullOrEmpty(snap.NodeVersion))
            {
                lblNodeStatus.Text = string.Format("▲ Node.js: {0} (需要 >= 20)", snap.NodeVersion);
                lblNodeStatus.ForeColor = Color.FromArgb(180, 83, 9);
            }
            else
            {
                lblNodeStatus.Text = "✖ Node.js: 未安装 (需要 >= 20)";
                lblNodeStatus.ForeColor = Color.FromArgb(185, 28, 28);
            }

            if (snap.GitOk)
            {
                string shortGit = snap.GitVersion.Replace("git version ", "");
                lblGitStatus.Text = string.Format("● Git: {0}", shortGit);
                lblGitStatus.ForeColor = Color.FromArgb(21, 128, 61);
            }
            else
            {
                lblGitStatus.Text = "✖ Git: 未安装";
                lblGitStatus.ForeColor = Color.FromArgb(185, 28, 28);
            }

            if (snap.RepoExists && snap.PluginExists)
            {
                lblRepoStatus.Text = "● 仓库与插件: 已就绪";
                lblRepoStatus.ForeColor = Color.FromArgb(21, 128, 61);
            }
            else if (snap.RepoExists)
            {
                lblRepoStatus.Text = "▲ 仓库已存在，插件待安装";
                lblRepoStatus.ForeColor = Color.FromArgb(180, 83, 9);
            }
            else
            {
                lblRepoStatus.Text = "○ 仓库未克隆，请点「一键自动装载」";
                lblRepoStatus.ForeColor = Color.FromArgb(71, 85, 105);
            }

            btnInstallDeps.Enabled = !taskRunning && (!snap.NodeOk || !snap.GitOk);
            ApplyHealthBanner(snap.Health);

            if (!snap.Health.ExtensionConnected && !autoCopiedOnce && snap.ExtensionDirExists)
            {
                autoCopiedOnce = true;
                CopyExtensionPathToClipboard(false);
                if (!userToggledTopMost && !chkTopMost.Checked)
                {
                    chkTopMost.Checked = true;
                }
            }

            if (logSummary)
            {
                AppendLog(string.Format("[检测] Node={0} | Git={1} | 仓库={2} | 插件={3} | 守护进程={4} | 扩展已连接={5}",
                    snap.NodeOk ? snap.NodeVersion : "缺失",
                    snap.GitOk ? "OK" : "缺失",
                    snap.RepoExists ? "OK" : "未克隆",
                    snap.PluginExists ? "OK" : "未安装",
                    snap.Health.DaemonReachable ? "运行中" : "未启动",
                    snap.Health.ExtensionConnected ? "true" : "false"));
            }
        }

        private void PollHealthAsync()
        {
            if (Interlocked.CompareExchange(ref pollInFlight, 1, 0) != 0)
            {
                return;
            }

            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    HealthStatus health = Diagnostics.ProbeDaemonHealth();
                    if (!IsDisposed)
                    {
                        BeginInvoke(new Action(delegate
                        {
                            latestEnv.Health = health;
                            ApplyHealthBanner(health);
                        }));
                    }
                }
                finally
                {
                    Interlocked.Exchange(ref pollInFlight, 0);
                }
            });
        }

        private void ApplyHealthBanner(HealthStatus health)
        {
            if (health.ExtensionConnected)
            {
                lblDaemonStatus.Text = string.Format("● 守护进程: PID {0} (已连接)", health.DaemonPid);
                lblDaemonStatus.ForeColor = Color.FromArgb(21, 128, 61);

                pnlLiveBanner.BackColor = Color.FromArgb(220, 252, 231);
                pnlLiveBanner.BorderColor = Color.FromArgb(34, 197, 94);
                lblLiveBanner.ForeColor = Color.FromArgb(21, 128, 61);
                lblLiveBanner.Text = "✅ Chrome Live 已成功连接！现在可以关闭本窗口，回到 Antigravity 直接使用。";

                if (lastConnectedState != true)
                {
                    lastConnectedState = true;
                    AppendLog(string.Format("[成功] Chrome 扩展已连线 (PID={0}, Ext={1})！",
                        health.DaemonPid,
                        string.IsNullOrEmpty(health.ExtensionVersion) ? "1.0.0" : health.ExtensionVersion));
                }
            }
            else if (health.DaemonReachable)
            {
                string pidText = health.DaemonPid > 0 ? health.DaemonPid.ToString() : "运行中";
                lblDaemonStatus.Text = string.Format("▲ 守护进程: PID {0} (待连扩展)", pidText);
                lblDaemonStatus.ForeColor = Color.FromArgb(180, 83, 9);

                pnlLiveBanner.BackColor = Color.FromArgb(254, 243, 199);
                pnlLiveBanner.BorderColor = Color.FromArgb(245, 158, 11);
                lblLiveBanner.ForeColor = Color.FromArgb(180, 83, 9);
                lblLiveBanner.Text = string.Format("🟠 守护进程已运行 (PID: {0}) — 等待在 Chrome 中加载 extension（extensionConnected: false）", pidText);

                if (!userToggledTopMost && !chkTopMost.Checked)
                {
                    chkTopMost.Checked = true;
                }
                if (lastConnectedState == true)
                {
                    AppendLog("[提示] Chrome 扩展连接已断开，等待重新加载或唤醒。");
                }
                lastConnectedState = false;
            }
            else
            {
                lblDaemonStatus.Text = "○ 守护进程: 未启动";
                lblDaemonStatus.ForeColor = Color.FromArgb(100, 116, 139);

                pnlLiveBanner.BackColor = Color.FromArgb(241, 245, 249);
                pnlLiveBanner.BorderColor = Color.FromArgb(203, 213, 225);
                lblLiveBanner.ForeColor = Color.FromArgb(71, 85, 105);
                lblLiveBanner.Text = "⚪ 守护进程未启动 — 请先点击上方「一键自动装载」或「启动守护进程」";
                lastConnectedState = false;
            }
            pnlLiveBanner.Invalidate();
        }

        private void StartInstallDependencies()
        {
            if (taskRunning) return;
            SetTaskRunning(true);

            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    string winget = Diagnostics.FindWingetExecutable();
                    if (string.IsNullOrEmpty(winget))
                    {
                        AppendLog("[错误] 未检测到 winget，请手动安装 Node.js (>=20): https://nodejs.org/ 与 Git: https://git-scm.com/");
                        return;
                    }

                    if (!latestEnv.NodeOk)
                    {
                        AppendLog("[winget] 正在安装 OpenJS.NodeJS.LTS ...");
                        int code = RunStreamingCommand(winget, "install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements", "");
                        AppendLog(string.Format("[winget] Node.js 安装退出码: {0}", code));
                    }

                    if (!latestEnv.GitOk)
                    {
                        AppendLog("[winget] 正在安装 Git.Git ...");
                        int code = RunStreamingCommand(winget, "install -e --id Git.Git --accept-package-agreements --accept-source-agreements", "");
                        AppendLog(string.Format("[winget] Git 安装退出码: {0}", code));
                    }

                    Diagnostics.RefreshProcessPathFromRegistry();
                    EnvSnapshot updated = Diagnostics.CollectEnvironment();
                    BeginInvoke(new Action(delegate
                    {
                        ApplyEnvironmentSnapshot(updated, true);
                    }));
                }
                finally
                {
                    SetTaskRunning(false);
                }
            });
        }

        private void StartAutoSetupPipeline()
        {
            if (taskRunning) return;
            SetTaskRunning(true);

            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    Diagnostics.RefreshProcessPathFromRegistry();
                    string nodeExe = Diagnostics.FindNodeExecutable();
                    string gitExe = Diagnostics.FindGitExecutable();
                    string repoDir = Diagnostics.GetRepoDir();

                    EnvSnapshot preCheck = Diagnostics.CollectEnvironment();
                    if (!preCheck.NodeOk)
                    {
                        AppendLog("[阻断] 未检测到 Node.js >= 20。请点击「winget 安装缺失环境」或手动安装 Node.js LTS 后点「重新检测」。");
                        BeginInvoke(new Action(delegate { ApplyEnvironmentSnapshot(preCheck, false); }));
                        return;
                    }

                    if (!File.Exists(Path.Combine(repoDir, "bin", "chrome-live.mjs")))
                    {
                        if (string.IsNullOrEmpty(gitExe))
                        {
                            AppendLog("[阻断] 未检测到 Git，无法自动克隆仓库。请点击「winget 安装缺失环境」或手动安装 Git。");
                            BeginInvoke(new Action(delegate { ApplyEnvironmentSnapshot(preCheck, false); }));
                            return;
                        }

                        string parentDir = Path.GetDirectoryName(repoDir);
                        if (!string.IsNullOrEmpty(parentDir) && !Directory.Exists(parentDir))
                        {
                            Directory.CreateDirectory(parentDir);
                        }

                        AppendLog(string.Format("[Step 1] 正在克隆仓库到: {0}", repoDir));
                        int cloneCode = RunStreamingCommand(
                            gitExe,
                            string.Format("clone \"{0}\" \"{1}\"", Program.RepoCloneUrl, repoDir),
                            parentDir);
                        if (cloneCode != 0)
                        {
                            AppendLog(string.Format("[错误] git clone 失败 (退出码 {0})，请检查网络或代理设置。", cloneCode));
                            return;
                        }
                    }
                    else
                    {
                        AppendLog("[Step 1] 已存在 chrome-live-for-antigravity 仓库，跳过克隆。");
                    }

                    AppendLog("[Step 1] 运行 node ./bin/chrome-live.mjs setup ...");
                    int setupCode = RunStreamingCommand(nodeExe, "./bin/chrome-live.mjs setup", repoDir);
                    if (setupCode != 0)
                    {
                        AppendLog(string.Format("[警告] setup 返回退出码 {0}", setupCode));
                    }

                    AppendLog("[Step 1] 运行 node ./bin/chrome-live.mjs install --with-plugin ...");
                    int installCode = RunStreamingCommand(nodeExe, "./bin/chrome-live.mjs install --with-plugin", repoDir);
                    if (installCode != 0)
                    {
                        AppendLog(string.Format("[警告] install --with-plugin 返回退出码 {0}", installCode));
                    }

                    AppendLog("[Step 1] 启动本地守护进程 node ./bin/chrome-live.mjs start ...");
                    int startCode = RunStreamingCommand(nodeExe, "./bin/chrome-live.mjs start", repoDir);
                    if (startCode != 0)
                    {
                        AppendLog(string.Format("[警告] start 返回退出码 {0}", startCode));
                    }

                    EnvSnapshot after = Diagnostics.CollectEnvironment();
                    BeginInvoke(new Action(delegate
                    {
                        ApplyEnvironmentSnapshot(after, true);
                        if (!after.Health.ExtensionConnected)
                        {
                            CopyExtensionPathToClipboard(true);
                            if (!userToggledTopMost)
                            {
                                chkTopMost.Checked = true;
                            }
                            AppendLog("[Step 2] 请按下方 3 步打开 Chrome/Edge 扩展页加载已解压扩展（路径已在剪贴板）。");
                        }
                    }));
                }
                catch (Exception ex)
                {
                    AppendLog("[异常] 自动装载失败: " + ex.Message);
                }
                finally
                {
                    SetTaskRunning(false);
                }
            });
        }

        private void StartDaemonOnlyAsync()
        {
            if (taskRunning) return;
            SetTaskRunning(true);

            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    string nodeExe = Diagnostics.FindNodeExecutable();
                    string repoDir = Diagnostics.GetRepoDir();
                    if (string.IsNullOrEmpty(nodeExe) || !File.Exists(Path.Combine(repoDir, "bin", "chrome-live.mjs")))
                    {
                        AppendLog("[提示] 请先点击「一键自动装载」完成前置安装。");
                        return;
                    }
                    AppendLog("[守护进程] 正在执行 node ./bin/chrome-live.mjs start ...");
                    RunStreamingCommand(nodeExe, "./bin/chrome-live.mjs start", repoDir);
                    EnvSnapshot snap = Diagnostics.CollectEnvironment();
                    BeginInvoke(new Action(delegate { ApplyEnvironmentSnapshot(snap, true); }));
                }
                finally
                {
                    SetTaskRunning(false);
                }
            });
        }

        private int RunStreamingCommand(string exePath, string arguments, string workingDir)
        {
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = exePath;
            psi.Arguments = arguments;
            if (!string.IsNullOrEmpty(workingDir) && Directory.Exists(workingDir))
            {
                psi.WorkingDirectory = workingDir;
            }
            psi.UseShellExecute = false;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.CreateNoWindow = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;

            using (Process proc = new Process())
            {
                proc.StartInfo = psi;
                proc.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (!string.IsNullOrEmpty(e.Data))
                    {
                        AppendLog("  " + e.Data);
                    }
                };
                proc.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (!string.IsNullOrEmpty(e.Data))
                    {
                        AppendLog("  [stderr] " + e.Data);
                    }
                };
                proc.Start();
                proc.BeginOutputReadLine();
                proc.BeginErrorReadLine();
                proc.WaitForExit();
                return proc.ExitCode;
            }
        }

        private void CopyExtensionPathToClipboard(bool logFeedback)
        {
            string extPath = Diagnostics.GetExtensionDir();
            for (int attempt = 0; attempt < 2; attempt++)
            {
                try
                {
                    Clipboard.SetText(extPath);
                    if (logFeedback)
                    {
                        AppendLog("[剪贴板] 已复制 extension 路径: " + extPath);
                    }
                    return;
                }
                catch
                {
                    Thread.Sleep(40);
                }
            }
            AppendLog("[警告] 剪贴板暂时被占用，请手动复制输入框中的路径。");
        }

        private void OpenBrowserExtensionsPage(bool preferEdge)
        {
            CopyExtensionPathToClipboard(false);
            if (!userToggledTopMost)
            {
                chkTopMost.Checked = true;
            }

            try
            {
                if (preferEdge)
                {
                    string edgeExe = Diagnostics.FindEdgeExecutable();
                    if (!string.IsNullOrEmpty(edgeExe))
                    {
                        Process.Start(edgeExe, "edge://extensions");
                        AppendLog("[Step 2] 已打开 Edge 扩展页 (edge://extensions)，路径已复制到剪贴板。");
                        return;
                    }
                    Process.Start("microsoft-edge:edge://extensions");
                    AppendLog("[Step 2] 已唤起 Edge 扩展页，路径已复制到剪贴板。");
                    return;
                }

                string chromeExe = Diagnostics.FindChromeExecutable();
                if (!string.IsNullOrEmpty(chromeExe))
                {
                    Process.Start(chromeExe, "chrome://extensions");
                    AppendLog("[Step 2] 已打开 Chrome 扩展页 (chrome://extensions)，路径已复制到剪贴板。");
                    return;
                }

                string fallbackEdge = Diagnostics.FindEdgeExecutable();
                if (!string.IsNullOrEmpty(fallbackEdge))
                {
                    Process.Start(fallbackEdge, "edge://extensions");
                    AppendLog("[Step 2] 未检测到 Chrome，已改用 Edge 打开扩展页，路径已复制到剪贴板。");
                    return;
                }

                Process.Start("chrome://extensions");
                AppendLog("[Step 2] 已尝试打开 chrome://extensions。");
            }
            catch (Exception ex)
            {
                AppendLog("[错误] 无法自动打开浏览器扩展页: " + ex.Message + "。请手动打开 chrome://extensions 并按 Ctrl+V 粘贴路径。");
            }
        }

        private void OpenExtensionFolder()
        {
            string extPath = Diagnostics.GetExtensionDir();
            CopyExtensionPathToClipboard(false);
            if (!Directory.Exists(extPath))
            {
                AppendLog("[提示] extension 文件夹尚不存在，请先点击「一键自动装载」。");
                return;
            }

            try
            {
                Process.Start("explorer.exe", string.Format("\"{0}\"", extPath));
                AppendLog("[Step 2] 已在资源管理器打开 extension 文件夹，可直接拖入 Chrome 扩展页！");
            }
            catch (Exception ex)
            {
                AppendLog("[错误] 打开文件夹失败: " + ex.Message);
            }
        }
    }
}
