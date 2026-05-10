param(
  [string]$TaskName = 'IranRunnerAutoUpdate',
  [int]$IntervalMinutes = 180
)

$ErrorActionPreference = 'Stop'

if ($IntervalMinutes -lt 1) {
  throw 'IntervalMinutes must be at least 1.'
}

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$runnerScript = Join-Path $repoRoot 'scripts\update-production-from-github.ps1'

if (-not (Test-Path $runnerScript)) {
  throw "Missing updater script at $runnerScript"
}

$taskCommand = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$runnerScript`""

& schtasks.exe /Create `
  /TN $TaskName `
  /TR $taskCommand `
  /SC MINUTE `
  /MO $IntervalMinutes `
  /RU SYSTEM `
  /RL HIGHEST `
  /F | Out-Null

Write-Host "Scheduled task '$TaskName' created to check GitHub every $IntervalMinutes minute(s)."
