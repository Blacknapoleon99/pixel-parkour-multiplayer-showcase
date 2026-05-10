$ErrorActionPreference = 'Stop'

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$logDir = Join-Path $repoRoot 'logs'
$supervisorLog = Join-Path $logDir 'iranrunner-supervisor.log'
$runnerScript = Join-Path $PSScriptRoot 'run-production-server.ps1'

New-Item -ItemType Directory -Path $logDir -Force | Out-Null
Set-Location $repoRoot

function Write-Log {
  param([string]$Message)

  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
  Add-Content -Path $supervisorLog -Value $line
  Write-Host $line
}

while ($true) {
  Write-Log 'Starting IranRunner production server.'
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $runnerScript
  $exitCode = $LASTEXITCODE
  Write-Log "IranRunner production server exited with code $exitCode. Restarting in 1 second."
  Start-Sleep -Seconds 1
}
