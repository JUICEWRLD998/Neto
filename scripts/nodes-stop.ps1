$ErrorActionPreference = "SilentlyContinue"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$NodesDir = Join-Path $RepoRoot ".neto-nodes"

foreach ($role in @("shipper", "broker", "carrier")) {
    $pidFile = Join-Path $NodesDir "$role\fnn.pid"
    if (Test-Path $pidFile) {
        $procId = Get-Content $pidFile | Select-Object -First 1
        if ($procId) {
            Stop-Process -Id ([int]$procId) -Force
            Write-Host "Stopped $role (PID $procId)"
        }
        Remove-Item $pidFile -Force
    }
}
