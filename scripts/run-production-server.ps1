$ErrorActionPreference = 'Stop'

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$logDir = Join-Path $repoRoot 'logs'
$stdoutLog = Join-Path $logDir 'iranrunner-server.log'
$stderrLog = Join-Path $logDir 'iranrunner-server-error.log'
$envBootstrap = Join-Path $PSScriptRoot 'import-production-env.ps1'

New-Item -ItemType Directory -Path $logDir -Force | Out-Null
Set-Location $repoRoot

if (Test-Path $envBootstrap) {
  . $envBootstrap
}

if (-not (Test-Path (Join-Path $repoRoot 'dist\\server.cjs'))) {
  throw "Missing build output at dist\\server.cjs. Run 'npm run build' first."
}

$nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
$nodeExe = if ($nodeCommand) { $nodeCommand.Source } else { $null }
if (-not $nodeExe) {
  throw "node.exe was not found in PATH. Install Node.js 20 LTS and reopen PowerShell."
}

Add-Content -Path $stdoutLog -Value ("[{0}] Starting dist\\server.cjs" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
$serverEntry = Join-Path $repoRoot 'dist\\server.cjs'
$escapedNode = $nodeExe.Replace('"', '""')
$escapedServerEntry = $serverEntry.Replace('"', '""')
$escapedStdoutLog = $stdoutLog.Replace('"', '""')
$escapedStderrLog = $stderrLog.Replace('"', '""')
$command = "`"$escapedNode`" `"$escapedServerEntry`" 1>> `"$escapedStdoutLog`" 2>> `"$escapedStderrLog`""
& cmd.exe /d /c $command
exit $LASTEXITCODE
