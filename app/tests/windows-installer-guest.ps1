# Run ONLY in a disposable Windows Sandbox as its signed-in user.
param([ValidateSet('Prepare','Install','CheckInstalled','Reinstall','CheckReinstalled','Uninstall','CheckUninstalled')][string]$Phase)
$ErrorActionPreference = 'Stop'
if ($env:USERNAME -ne 'WDAGUtilityAccount' -or (Get-CimInstance Win32_ComputerSystem).Model -notmatch 'Virtual Machine') { exit 90 }
$runner = 'C:\KonaiTestInput\Konai-Setup-2.0.1-x64.exe'
$testArea = Join-Path $env:LOCALAPPDATA 'KonaiInstallerFixture'
$doc = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Konai test notes\working document.md'
$profileDir = Join-Path $env:APPDATA 'Konai'
$draft = Join-Path $profileDir 'drafts\c2850a25-823b-4a1e-a9b3-526225657cc9.json'
$draftBody = '{"key":"c2850a25-823b-4a1e-a9b3-526225657cc9","text":"unsaved guest test","time":1700000000000,"size":18}'
$docBody = "# Sandbox document with spaces"
$classes = 'HKCU:\Software\Classes'
$sentinel = 'KonaiTest.ExistingEditor'
$progId = 'Konai.Document'
$exts = 'md','markdown','mdown','mkd','mmd','text'
$code = 99
function Check($condition, [int]$errorCode, $why) {
  if (!$condition) { $script:code = $errorCode; throw $why }
}
function DefaultChoice($ext) {
  $key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.$ext\UserChoice"
  if (Test-Path $key) { $choice = Get-Item $key; return "$($choice.GetValue('ProgId'))/$($choice.GetValue('Hash'))" }
  return 'absent'
}
function Entry {
  $roots = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall','HKCU:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall')
  @($roots | Where-Object { Test-Path $_ } | ForEach-Object { Get-ChildItem $_ } |
    ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object { $_.DisplayName -match '^Konai(?:\s+\d[\d.]*)?$' })
}
function CheckData {
  Check (([IO.File]::ReadAllText($doc)) -ceq $docBody) 47 'Document content changed'
  Check (([IO.File]::ReadAllText($draft)) -ceq $draftBody) 48 'User draft changed'
}
function CheckAssociations([bool]$present) {
  $choices = Get-Content -Raw (Join-Path $testArea 'choices.json') | ConvertFrom-Json
  for ($n=0; $n -lt $exts.Count; $n++) {
    $ext = $exts[$n]
    Check (((Get-Item "$classes\.$ext").GetValue('')) -eq $sentinel) (10+$n) "Default registry value changed: $ext"
    Check ((DefaultChoice $ext) -eq $choices.$ext) (20+$n) "UserChoice changed: $ext"
    $key = Get-Item "$classes\.$ext\OpenWithProgids" -ErrorAction SilentlyContinue
    $has = $key -and ($key.GetValueNames() -contains $progId)
    Check ($has -eq $present) (30+$n) "Incorrect candidate for $ext"
    Check ($key.GetValueNames() -contains $sentinel) (60+$n) "Another app's Open With candidate was removed: $ext"
  }
}
try {
  switch ($Phase) {
    Prepare {
      New-Item -ItemType Directory -Path $testArea,([IO.Path]::GetDirectoryName($doc)) -Force | Out-Null
      [IO.File]::WriteAllText($doc, $docBody)
      $choices = @{}
      New-Item -Path "$classes\$sentinel\shell\open\command" -Force | Out-Null
      Set-Item -Path "$classes\$sentinel\shell\open\command" -Value ('"' + $env:WINDIR + '\system32\notepad.exe" "%1"')
      foreach ($ext in $exts) {
        $choices[$ext] = DefaultChoice $ext
        $key = New-Item -Path "$classes\.$ext" -Force
        Set-Item -Path $key.PSPath -Value $sentinel
        $candidates = New-Item -Path "$classes\.$ext\OpenWithProgids" -Force
        New-ItemProperty -Path $candidates.PSPath -Name $sentinel -PropertyType String -Value '' -Force | Out-Null
      }
      $choices | ConvertTo-Json | Set-Content (Join-Path $testArea 'choices.json')
    }
    {$_ -in 'Install','Reinstall'} {
      Check (Test-Path $runner) 50 'Expected setup not found'
      $localSetup = Join-Path $testArea 'Setup.exe'
      Copy-Item -LiteralPath $runner -Destination $localSetup -Force
      $p = Start-Process -FilePath $localSetup -ArgumentList '/S /currentuser' -PassThru
      Check ($p.WaitForExit(120000)) 51 'Installer timed out'
      Check ($p.ExitCode -eq 0) 52 "Installer failed: $($p.ExitCode)"
    }
    {$_ -in 'CheckInstalled','CheckReinstalled'} {
      CheckAssociations $true
      $entries = @(Entry)
      Check ($entries.Count -eq 1 -and $entries[0].DisplayVersion -eq '2.0.1') 40 'Invalid uninstall entry or version'
      $openCommand = (Get-Item "$classes\$progId\shell\open\command").GetValue('')
      Check ($openCommand -match '^"([^"]+)" "%1"$') 41 'Executable or argument missing quotes'
      $exe = [regex]::Match($openCommand,'^"([^"]+)"').Groups[1].Value
      Check (Test-Path $exe -PathType Leaf) 42 'Executable missing'
      [IO.File]::WriteAllText((Join-Path $testArea 'exe.txt'), $exe)
      if ($Phase -eq 'CheckInstalled') {
        $p = Start-Process -FilePath $exe -ArgumentList ('"' + $doc + '"') -PassThru
        $opened = $false
        for ($n=0; $n -lt 60; $n++) {
          Start-Sleep -Milliseconds 500
          $p.Refresh()
          if ($p.HasExited) { break }
          if ($p.MainWindowTitle -like '*working document*') { $opened = $true; break }
        }
        Check $opened 43 'Installed app did not open supplied document'
        $p.CloseMainWindow() | Out-Null
        Check ($p.WaitForExit(20000)) 44 'Installed app did not close'
        New-Item -ItemType Directory -Path ([IO.Path]::GetDirectoryName($draft)) -Force | Out-Null
        [IO.File]::WriteAllText($draft, $draftBody)
      }
      CheckData
    }
    Uninstall {
      $entries = @(Entry)
      Check ($entries.Count -eq 1) 45 'Uninstaller not registered'
      $cmd = $entries[0].UninstallString
      Check ($cmd -match '^"([^"]+)"') 46 'Unexpected uninstall command'
      $uninstaller = [regex]::Match($cmd,'^"([^"]+)"').Groups[1].Value
      $p = Start-Process -FilePath $uninstaller -ArgumentList '/S /currentuser' -PassThru
      Check ($p.WaitForExit(120000) -and $p.ExitCode -eq 0) 53 'Uninstaller failed'
      for ($n=0; $n -lt 60 -and @(Entry).Count; $n++) { Start-Sleep -Milliseconds 500 }
    }
    CheckUninstalled {
      CheckAssociations $false
      Check (@(Entry).Count -eq 0) 54 'Uninstall registration left behind'
      Check (!(Test-Path "$classes\$progId")) 55 'ProgID left behind'
      $exe = [IO.File]::ReadAllText((Join-Path $testArea 'exe.txt'))
      Check (!(Test-Path $exe)) 56 'Installed executable left behind'
      CheckData
    }
  }
  exit 0
} catch { if (Test-Path $testArea) { ($_ | Out-String) | Set-Content (Join-Path $testArea 'error.txt') }; exit $code }
