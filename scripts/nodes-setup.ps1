param(
    [switch]$ResetStore,
    [switch]$KeepAlive
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$BinDir = Join-Path $RepoRoot "bin"
$FnnExe = Join-Path $BinDir "fnn.exe"
$NodesDir = Join-Path $RepoRoot ".neto-nodes"
$Password = if ($env:FIBER_SECRET_KEY_PASSWORD) { $env:FIBER_SECRET_KEY_PASSWORD } else { "neto-testnet-local" }

if (-not (Test-Path $FnnExe)) {
    New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
    $Archive = Join-Path $BinDir "fnn_v0.10.1-x86_64-windows.tar.gz"
    Write-Host "Downloading fnn v0.10.1 for Windows..."
    curl.exe -fSL "https://github.com/nervosnetwork/fiber/releases/download/v0.10.1/fnn_v0.10.1-x86_64-windows.tar.gz" -o $Archive
    tar -xzf $Archive -C $BinDir
}

Write-Host "Ensuring Pudge Testnet wallets exist..."
node (Join-Path $RepoRoot "scripts\wallets.mjs")

$Roles = @(
    @{ Id = "shipper"; Name = "neto-shipper"; P2pPort = 8228; RpcPort = 8227 },
    @{ Id = "broker";  Name = "neto-broker";  P2pPort = 8238; RpcPort = 8237 },
    @{ Id = "carrier"; Name = "neto-carrier"; P2pPort = 8248; RpcPort = 8247 }
)

# nUSD (test dollar xUDT issued by scripts/nusd-issue.mjs) joins the UDT whitelist when it exists.
$NusdBlock = ""
$NusdFile = Join-Path $RepoRoot "evidence\nusd-token.json"
if (Test-Path $NusdFile) {
    $nusd = Get-Content $NusdFile -Raw | ConvertFrom-Json
    $NusdBlock = @"

    - name: nUSD
      script:
        code_hash: $($nusd.typeScript.code_hash)
        hash_type: $($nusd.typeScript.hash_type)
        args: $($nusd.typeScript.args)
      cell_deps:
        - type_id:
            code_hash: 0x00000000000000000000000000000000000000000000000000545950455f4944
            hash_type: type
            args: 0x44ec8b96663e06cc94c8c468a4d46d7d9af69eaf418f6390c9f11bb763dda0ae
      auto_accept_amount: 1
"@
}

foreach ($role in $Roles) {
    $roleDir = Join-Path $NodesDir $role.Id
    New-Item -ItemType Directory -Force -Path $roleDir | Out-Null

    if ($ResetStore) {
        $storeDir = Join-Path $roleDir "fiber\store"
        if (Test-Path $storeDir) {
            Remove-Item -Recurse -Force $storeDir
        }
    }

    $configPath = Join-Path $roleDir "config.yml"
    $configContent = @"
fiber:
  listening_addr: "/ip4/127.0.0.1/tcp/$($role.P2pPort)"
  announced_node_name: "$($role.Name)"
  bootnode_addrs: []
  announce_listening_addr: true
  announce_private_addr: true
  announced_addrs:
    - "/ip4/127.0.0.1/tcp/$($role.P2pPort)"
  chain: testnet
  scripts:
    - name: FundingLock
      script:
        code_hash: 0x6c67887fe201ee0c7853f1682c0b77c0e6214044c156c7558269390a8afa6d7c
        hash_type: type
        args: 0x
      cell_deps:
        - type_id:
            code_hash: 0x00000000000000000000000000000000000000000000000000545950455f4944
            hash_type: type
            args: 0x3cb7c0304fe53f75bb5727e2484d0beae4bd99d979813c6fc97c3cca569f10f6
        - cell_dep:
            out_point:
              tx_hash: 0x12c569a258dd9c5bd99f632bb8314b1263b90921ba31496467580d6b79dd14a7
              index: 0x0
            dep_type: code
    - name: CommitmentLock
      script:
        code_hash: 0x740dee83f87c6f309824d8fd3fbdd3c8380ee6fc9acc90b1a748438afcdf81d8
        hash_type: type
        args: 0x
      cell_deps:
        - type_id:
            code_hash: 0x00000000000000000000000000000000000000000000000000545950455f4944
            hash_type: type
            args: 0xf7e458887495cf70dd30d1543cad47dc1dfe9d874177bf19291e4db478d5751b
        - cell_dep:
            out_point:
              tx_hash: 0x12c569a258dd9c5bd99f632bb8314b1263b90921ba31496467580d6b79dd14a7
              index: 0x0
            dep_type: code

rpc:
  listening_addr: "127.0.0.1:$($role.RpcPort)"

ckb:
  rpc_url: "https://testnet.ckbapp.dev/"
  udt_whitelist:
    - name: RUSD
      script:
        code_hash: 0x1142755a044bf2ee358cba9f2da187ce928c91cd4dc8692ded0337efa677d21a
        hash_type: type
        args: 0x878fcc6f1f08d48e87bb1c3b3d5083f23f8a39c5d5c764f253b55b998526439b
      cell_deps:
        - type_id:
            code_hash: 0x00000000000000000000000000000000000000000000000000545950455f4944
            hash_type: type
            args: 0x97d30b723c0b2c66e9cb8d4d0df4ab5d7222cbb00d4a9a2055ce2e5d7f0d8b0f
      auto_accept_amount: 1000000000$NusdBlock

services:
  - fiber
  - rpc
  - ckb
"@
    [System.IO.File]::WriteAllText($configPath, $configContent, (New-Object System.Text.UTF8Encoding $false))

    # Check if already responding on RPC
    $alreadyRunning = $false
    try {
        $probe = Invoke-RestMethod -Uri "http://127.0.0.1:$($role.RpcPort)" -Method Post -ContentType "application/json" -Body '{"jsonrpc":"2.0","id":1,"method":"node_info","params":[]}' -TimeoutSec 2
        if ($probe.result.pubkey) {
            $alreadyRunning = $true
            Write-Host "[$($role.Id)] already running (pubkey: $($probe.result.pubkey))"
        }
    } catch {}

    if (-not $alreadyRunning) {
        Write-Host "[$($role.Id)] starting fnn on P2P :$($role.P2pPort), RPC :$($role.RpcPort)..."
        $env:FIBER_SECRET_KEY_PASSWORD = $Password
        $env:RUST_LOG = "info"
        $stdoutLog = Join-Path $roleDir "fnn.out.log"
        $stderrLog = Join-Path $roleDir "fnn.err.log"
        $proc = Start-Process -FilePath $FnnExe -ArgumentList @("-c", $configPath, "-d", $roleDir) -WorkingDirectory $roleDir -RedirectStandardOutput $stdoutLog -RedirectStandardError $stderrLog -PassThru -WindowStyle Hidden
        Set-Content -Path (Join-Path $roleDir "fnn.pid") -Value $proc.Id -Encoding UTF8
    }
}

Write-Host "Waiting for all 3 fnn nodes to respond to node_info..."
foreach ($role in $Roles) {
    $ready = $false
    for ($i = 0; $i -lt 30; $i++) {
        try {
            $resp = Invoke-RestMethod -Uri "http://127.0.0.1:$($role.RpcPort)" -Method Post -ContentType "application/json" -Body '{"jsonrpc":"2.0","id":1,"method":"node_info","params":[]}' -TimeoutSec 2
            if ($resp.result.pubkey) {
                Write-Host "[$($role.Id)] READY | version=$($resp.result.version) | pubkey=$($resp.result.pubkey) | addrs=$($resp.result.addresses -join ',')"
                $ready = $true
                break
            }
        } catch {}
        Start-Sleep -Seconds 1
    }
    if (-not $ready) {
        $errLog = Join-Path $NodesDir "$($role.Id)\fnn.err.log"
        $outLog = Join-Path $NodesDir "$($role.Id)\fnn.out.log"
        Write-Host "ERROR: [$($role.Id)] did not become ready. Logs:"
        if (Test-Path $errLog) { Get-Content $errLog -Tail 30 }
        if (Test-Path $outLog) { Get-Content $outLog -Tail 30 }
        exit 1
    }
}

Write-Host "All 3 Neto fnn v0.10.1 nodes are running on CKB Pudge Testnet!"

if ($KeepAlive) {
    Write-Host "Keeping 3 fnn nodes alive in daemon mode..."
    while ($true) {
        Start-Sleep -Seconds 30
    }
}
