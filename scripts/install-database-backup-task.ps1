param(
  [string]$TaskName = 'IranRunnerDatabaseBackup',
  [int]$IntervalMinutes = 15
)

$ErrorActionPreference = 'Stop'

if ($IntervalMinutes -lt 1) {
  throw 'IntervalMinutes must be at least 1.'
}

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$runnerScript = Join-Path $repoRoot 'scripts\run-database-backup.ps1'

if (-not (Test-Path $runnerScript)) {
  throw "Missing backup runner script at $runnerScript"
}

$taskCommand = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$runnerScript`""

try {
  $trigger = New-ScheduledTaskTrigger `
    -Once `
    -At (Get-Date).AddMinutes(1) `
    -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes) `
    -RepetitionDuration ([TimeSpan]::MaxValue)
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$runnerScript`""
  $principal = New-ScheduledTaskPrincipal -UserId "$env:UserDomain\$env:UserName" -LogonType S4U -RunLevel Limited

  Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $action `
    -Trigger $trigger `
    -Principal $principal `
    -Description 'Refresh the on-laptop IranRunner live database backup.' `
    -Force | Out-Null
} catch {
  & schtasks.exe /Create `
    /TN $TaskName `
    /TR $taskCommand `
    /SC MINUTE `
    /MO $IntervalMinutes `
    /F | Out-Null
}

Write-Host "Scheduled task '$TaskName' created to refresh the local database backup every $IntervalMinutes minute(s)."
