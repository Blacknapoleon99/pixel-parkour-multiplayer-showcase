$ErrorActionPreference = 'Stop'

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$logDir = Join-Path $repoRoot 'logs'
$logPath = Join-Path $logDir 'iranrunner-db-backup.log'
$envBootstrap = Join-Path $PSScriptRoot 'import-production-env.ps1'

New-Item -ItemType Directory -Path $logDir -Force | Out-Null
Set-Location $repoRoot

if (Test-Path $envBootstrap) {
  . $envBootstrap
}

$npmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue
$npmCmd = if ($npmCommand) { $npmCommand.Source } else { $null }
if (-not $npmCmd) {
  throw "npm.cmd was not found in PATH. Install Node.js 20 LTS and reopen PowerShell."
}

& $npmCmd run backup:db 2>&1 | Tee-Object -FilePath $logPath -Append
if ($LASTEXITCODE -ne 0) {
  throw "Database backup failed with exit code $LASTEXITCODE."
}
