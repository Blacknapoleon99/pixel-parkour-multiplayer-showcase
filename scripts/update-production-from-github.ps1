param(
  [string]$Remote = 'origin',
  [string]$Branch = 'codex/dev',
  [string]$ServerTaskName = 'IranRunnerServer'
)

$ErrorActionPreference = 'Stop'

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$logDir = Join-Path $repoRoot 'logs'
$logPath = Join-Path $logDir 'iranrunner-autoupdate.log'
$envBootstrap = Join-Path $PSScriptRoot 'import-production-env.ps1'

New-Item -ItemType Directory -Path $logDir -Force | Out-Null
Set-Location $repoRoot

if (Test-Path $envBootstrap) {
  . $envBootstrap
}

function Write-Log {
  param([string]$Message)

  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
  Add-Content -Path $logPath -Value $line
  Write-Host $line
}

function Invoke-LoggedCommand {
  param(
    [string]$CommandPath,
    [string[]]$Arguments,
    [string]$Description
  )

  Write-Log $Description
  & $CommandPath @Arguments 2>&1 | Tee-Object -FilePath $logPath -Append
  if ($LASTEXITCODE -ne 0) {
    throw "$Description failed with exit code $LASTEXITCODE."
  }
}

$gitCommand = Get-Command git.exe -ErrorAction SilentlyContinue
$gitCmd = if ($gitCommand) { $gitCommand.Source } else { $null }
if (-not $gitCmd) {
  throw 'git.exe was not found in PATH.'
}

$npmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue
$npmCmd = if ($npmCommand) { $npmCommand.Source } else { $null }
if (-not $npmCmd) {
  throw 'npm.cmd was not found in PATH.'
}

$gitBaseArgs = @('-c', "safe.directory=$repoRoot")
$generatedTrackedFiles = @(
  'public/video/airstrike-video-meta.json',
  'public/video/level2-intro-video-meta.json',
  'public/video/level3-intro-video-meta.json'
)

Invoke-LoggedCommand $gitCmd ($gitBaseArgs + @('fetch', $Remote, $Branch)) "Fetching $Remote/$Branch"
Invoke-LoggedCommand $gitCmd ($gitBaseArgs + @('restore', '--') + $generatedTrackedFiles) 'Restoring generated tracked metadata files'

$dirtyStatus = & $gitCmd @gitBaseArgs status --porcelain --untracked-files=no
if ($LASTEXITCODE -ne 0) {
  throw 'Unable to determine git working tree status.'
}

if ($dirtyStatus) {
  Write-Log 'Working tree is dirty. Skipping automatic update to avoid overwriting local changes.'
  $dirtyStatus | Tee-Object -FilePath $logPath -Append
  exit 0
}

$localSha = (& $gitCmd @gitBaseArgs rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0) {
  throw 'Unable to determine current commit SHA.'
}

$remoteSha = (& $gitCmd @gitBaseArgs rev-parse "$Remote/$Branch").Trim()
if ($LASTEXITCODE -ne 0) {
  throw "Unable to determine target commit SHA for $Remote/$Branch."
}

if ($localSha -eq $remoteSha) {
  Write-Log "Already up to date at $localSha."
  exit 0
}

Write-Log "Updating from $localSha to $remoteSha."

try {
  $runtime = Invoke-RestMethod 'http://localhost:3000/api/admin/runtime' -UseBasicParsing -TimeoutSec 10
  $activePlayers = if ($null -ne $runtime.sessions.activePlayers) { [int]$runtime.sessions.activePlayers } else { 0 }
  $occupiedSessions = if ($null -ne $runtime.sessions.occupiedSessions) { [int]$runtime.sessions.occupiedSessions } else { 0 }
  if ($activePlayers -gt 0 -or $occupiedSessions -gt 0) {
    Write-Log "Skipping deploy because gameplay is active. activePlayers=$activePlayers occupiedSessions=$occupiedSessions"
    exit 0
  }
  Write-Log "No active gameplay detected. Proceeding with deploy."
} catch {
  Write-Log 'Could not read local runtime session stats. Continuing with deploy.'
}

$serverTask = Get-ScheduledTask -TaskName $ServerTaskName -ErrorAction SilentlyContinue
if ($serverTask) {
  try {
    Stop-ScheduledTask -TaskName $ServerTaskName -ErrorAction SilentlyContinue
    Write-Log "Stopped scheduled task $ServerTaskName before deploy."
    Start-Sleep -Seconds 3
  } catch {
    Write-Log "Could not stop scheduled task $ServerTaskName cleanly. Continuing with update."
  }
} else {
  Write-Log "Scheduled task $ServerTaskName was not found. The update will not restart the app automatically."
}

Invoke-LoggedCommand $gitCmd ($gitBaseArgs + @('checkout', $Branch)) "Checking out $Branch"
Invoke-LoggedCommand $gitCmd ($gitBaseArgs + @('pull', '--ff-only', $Remote, $Branch)) "Pulling latest code"
if (Test-Path $envBootstrap) {
  . $envBootstrap
}
Invoke-LoggedCommand $npmCmd @('ci') 'Installing npm dependencies'
Invoke-LoggedCommand $npmCmd @('run', 'build') 'Building production bundle'
Invoke-LoggedCommand $gitCmd ($gitBaseArgs + @('restore', '--') + $generatedTrackedFiles) 'Restoring generated tracked metadata files after build'

if ($serverTask) {
  Start-ScheduledTask -TaskName $ServerTaskName
  Write-Log "Started scheduled task $ServerTaskName after deploy."

  for ($attempt = 1; $attempt -le 12; $attempt++) {
    try {
      $response = Invoke-WebRequest 'http://localhost:3000/api/health' -UseBasicParsing -TimeoutSec 10
      if ($response.Content -match '"status":"ok"') {
        Write-Log "Health check passed on attempt $attempt."
        exit 0
      }
    } catch {
      Write-Log "Health check attempt $attempt failed. Retrying in 5 seconds."
    }

    Start-Sleep -Seconds 5
  }

  throw 'Update completed, but the localhost health check did not pass in time.'
}

Write-Log 'Update completed. Install the IranRunnerServer scheduled task to enable automatic restarts after deploys.'
