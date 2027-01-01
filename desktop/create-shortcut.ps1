$ErrorActionPreference = 'Stop'

$desktopDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$electronExe = Join-Path $desktopDir 'node_modules\electron\dist\electron.exe'
$iconPath = Join-Path $desktopDir 'assets\app-icon.ico'

if (-not (Test-Path $electronExe)) {
  throw "Electron executable not found at $electronExe. Run 'npm install' in desktop/ first."
}
if (-not (Test-Path $iconPath)) {
  throw "App icon not found at $iconPath. Run 'npm run generate-icon' in desktop/ first."
}

$wsh = New-Object -ComObject WScript.Shell

$locations = @(
  [Environment]::GetFolderPath('Desktop'),
  [Environment]::GetFolderPath('Programs')
)

foreach ($dir in $locations) {
  if (-not $dir -or -not (Test-Path $dir)) { continue }
  $oldShortcut = Join-Path $dir 'SyncRoom.lnk'
  if (Test-Path $oldShortcut) { Remove-Item $oldShortcut -Force }

  $shortcutPath = Join-Path $dir 'EchoSpace.lnk'
  $shortcut = $wsh.CreateShortcut($shortcutPath)
  $shortcut.TargetPath = $electronExe
  $shortcut.Arguments = "`"$desktopDir`""
  $shortcut.WorkingDirectory = $desktopDir
  $shortcut.IconLocation = "$iconPath,0"
  $shortcut.Description = 'EchoSpace Desktop — Video, Voice & AI Collaboration'
  $shortcut.Save()
  Write-Host "Created shortcut: $shortcutPath"
}
