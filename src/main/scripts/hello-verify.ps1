# Triggers the Windows Hello prompt (fingerprint / face / PIN) and reports the result.
param(
  [string]$Message = '请使用指纹、面容或 PIN 验证身份'
)
$ErrorActionPreference = 'Stop'

# The native Windows Hello dialog can appear behind the app on some Windows
# builds. Keep nudging it to the front while the verification prompt is open.
# This uses only Win32 user32 calls - no extra software or dependencies.
$foregroundSource = @'
using System;
using System.Collections.Generic;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;

public static class HelloWindowPump {
    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc cb, IntPtr p);
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);

    private static volatile bool running = false;
    private static readonly HashSet<IntPtr> raised = new HashSet<IntPtr>();

    public static void Start(int seconds) {
        if (running) return;
        running = true;
        Thread t = new Thread(() => {
            DateTime end = DateTime.Now.AddSeconds(seconds);
            while (running && DateTime.Now < end) {
                RaiseHelloWindows();
                Thread.Sleep(120);
            }
        });
        t.IsBackground = true;
        t.Start();
    }

    public static void Stop() {
        running = false;
        lock (raised) {
            foreach (IntPtr h in raised) {
                if (IsWindow(h)) {
                    // Drop the temporary topmost flag once verification ends.
                    SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040);
                }
            }
            raised.Clear();
        }
    }

    private static bool IsHelloWindow(IntPtr h) {
        StringBuilder title = new StringBuilder(512);
        StringBuilder cls = new StringBuilder(256);
        GetWindowText(h, title, title.Capacity);
        GetClassName(h, cls, cls.Capacity);
        string t = title.ToString();
        string c = cls.ToString();
        if (t.IndexOf('简记', StringComparison.OrdinalIgnoreCase) >= 0) return false;
        return t.IndexOf('Windows 安全中心', StringComparison.OrdinalIgnoreCase) >= 0
            || t.IndexOf('Windows Security', StringComparison.OrdinalIgnoreCase) >= 0
            || t.IndexOf('Windows Hello', StringComparison.OrdinalIgnoreCase) >= 0
            || t.IndexOf('指纹', StringComparison.OrdinalIgnoreCase) >= 0
            || t.IndexOf('PIN', StringComparison.OrdinalIgnoreCase) >= 0
            || c.IndexOf('Credential', StringComparison.OrdinalIgnoreCase) >= 0
            || c.IndexOf('Windows.UI.Core.CoreWindow', StringComparison.OrdinalIgnoreCase) >= 0;
    }

    private static void RaiseHelloWindows() {
        try {
            EnumWindows((h, p) => {
                if (IsWindowVisible(h) && IsHelloWindow(h)) {
                    ShowWindow(h, 9); // SW_RESTORE
                    // Keep it above other windows for the whole verification;
                    // Stop() removes the topmost flag afterwards.
                    SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040);
                    BringWindowToTop(h);
                    SetForegroundWindow(h);
                    lock (raised) raised.Add(h);
                }
                return true;
            }, IntPtr.Zero);
        } catch { /* never fail verification because of the pump */ }
    }
}
'@
$pumpReady = $false
try { Add-Type -TypeDefinition $foregroundSource -ErrorAction Stop | Out-Null; $pumpReady = $true } catch { }

try {
  $verifier = [Windows.Security.Credentials.UI.UserConsentVerifier,Windows.Security.Credentials.UI,ContentType=WindowsRuntime]
  $resultType = [Windows.Security.Credentials.UI.UserConsentVerificationResult,Windows.Security.Credentials.UI,ContentType=WindowsRuntime]

  Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  })[0]

  $op = $verifier::RequestVerificationAsync($Message)
  $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($op))
  if ($pumpReady) { [HelloWindowPump]::Start(30) }
  $task.Wait(-1) | Out-Null
  if ($pumpReady) { [HelloWindowPump]::Stop() }
  $result = $task.Result.ToString()

  [pscustomobject]@{
    ok = ($result -eq 'Verified')
    result = $result
  } | ConvertTo-Json -Compress
} catch {
  if ($pumpReady) { [HelloWindowPump]::Stop() }
  [pscustomobject]@{
    ok = $false
    result = 'Error'
    error = $_.Exception.Message
  } | ConvertTo-Json -Compress
}
