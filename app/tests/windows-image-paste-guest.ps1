# Run in Windows Sandbox with ClipboardRedirection disabled, app at C:\KonaiInput.
param([string]$Result = 'C:\KonaiCheck\result.txt')
$ErrorActionPreference = 'Stop'
if ($env:USERNAME -ne 'WDAGUtilityAccount' -or (Get-CimInstance Win32_ComputerSystem).Model -notmatch 'Virtual Machine') { exit 90 }
try {
    Add-Type -AssemblyName System.Windows.Forms,System.Drawing
    Add-Type @'
using System;
using System.Runtime.InteropServices;
public class PasteWin {
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int n);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
 [DllImport("user32.dll")] public static extern void mouse_event(uint f,int x,int y,int data,UIntPtr extra);
 public struct Rect {public int Left,Top,Right,Bottom;}
}
'@
    $tmpDir = Join-Path $env:TEMP ('konai paste # ' + [guid]::NewGuid())
    $null = New-Item -ItemType Directory -Path $tmpDir
    $note = Join-Path $tmpDir 'sample.md'
    [IO.File]::WriteAllText($note, 'Clipboard test')
    $bitmap = New-Object Drawing.Bitmap(1280,720)
    $paint = [Drawing.Graphics]::FromImage($bitmap)
    $paint.Clear([Drawing.Color]::CornflowerBlue)
    $paint.FillRectangle([Drawing.Brushes]::Gold, 600,0,680,720)
    $paint.Dispose()
    [Windows.Forms.Clipboard]::SetImage($bitmap)
    $bitmap.Dispose()
    $exe = 'C:\KonaiInput\Konai.exe'
    $app = Start-Process -PassThru -FilePath $exe -ArgumentList ('"' + $note + '"')
    $null = $app.WaitForInputIdle(20000)
    for ($i=0; $i -lt 120; $i++) {
        $app.Refresh()
        if ($app.MainWindowHandle -ne 0 -and $app.MainWindowTitle -match 'sample') { break }
        Start-Sleep -Milliseconds 250
    }
    if ($app.MainWindowTitle -notmatch 'sample') { throw ('Note never opened: ' + $app.MainWindowTitle) }
    $h = $app.MainWindowHandle
    $null = [PasteWin]::ShowWindowAsync($h,3)
    $null = [PasteWin]::SetForegroundWindow($h)
    Start-Sleep -Milliseconds 700
    $rect = New-Object PasteWin+Rect
    $null = [PasteWin]::GetWindowRect($h,[ref]$rect)
    $null = [PasteWin]::SetCursorPos(($rect.Left+$rect.Right)/2,($rect.Top+$rect.Bottom)/2)
    [PasteWin]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
    [PasteWin]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
    [Windows.Forms.SendKeys]::SendWait('^{END}')
    [Windows.Forms.SendKeys]::SendWait('^v')
    for ($i=0; $i -lt 70; $i++) {
        $asset = Get-ChildItem -LiteralPath (Join-Path $tmpDir 'assets') -Filter '*.png' -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($asset) { break }
        Start-Sleep -Milliseconds 200
    }
    if (!$asset) { throw 'No attachment after native Ctrl+V' }
    Start-Sleep -Milliseconds 500
    [Windows.Forms.SendKeys]::SendWait('^s')
    for ($i=0; $i -lt 50; $i++) {
        $body = [IO.File]::ReadAllText($note)
        if ($body.Contains('assets/' + $asset.Name)) { break }
        Start-Sleep -Milliseconds 200
    }
    if (!$body.Contains('assets/' + $asset.Name) -or !$body.StartsWith('Clipboard test')) { throw 'Wrong saved Markdown' }
    $saved = [Drawing.Bitmap]::FromFile($asset.FullName)
    try {
        if ($saved.Width -ne 1280 -or $saved.Height -ne 720 -or $saved.GetPixel(20,20).ToArgb() -ne [Drawing.Color]::CornflowerBlue.ToArgb() -or $saved.GetPixel(900,20).ToArgb() -ne [Drawing.Color]::Gold.ToArgb()) { throw 'Saved bitmap differs' }
    } finally { $saved.Dispose() }
    'PASS: native Windows bitmap clipboard -> Ctrl+V -> saved Markdown + matching two-color 1280x720 PNG' | Set-Content -LiteralPath $Result
} catch {
    ($_ | Out-String) | Set-Content -LiteralPath $Result
    exit 1
}
