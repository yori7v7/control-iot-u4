param(
    [ValidateSet('Validate','Install','Rollback','UpdateDuration','RollbackDuration','UpdateOriginal','RollbackOriginal','UpdateSupervisedOriginal','RollbackSupervisedOriginal')]
    [string]$Operation = 'Validate',
    [string]$BackupDirectory
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
[System.Net.WebRequest]::DefaultWebProxy = $null

$state = 'C:\ProgramData\VehiculoIoT\Cutover43'
$release = Join-Path $state 'release'
$taskName = 'VehiculoIoT-FastAPI-43'
$backupRoot = Join-Path $state 'phase-e-backups'
$marker = Join-Path $state 'dispatch.enabled'
$files = @(
    'app/platform43/auth.py', 'app/platform43/demos.py', 'app/platform43/operations.py',
    'app/platform43/sockets.py', 'app/platform43/physical_e.py'
)

function Assert-Inhibited {
    if (Test-Path -LiteralPath $marker) { throw 'Deten la operacion. El permiso de despacho sigue presente.' }
    $legacy = Get-ScheduledTask -TaskName 'VehiculoIoT-FastAPI' -TaskPath '\'
    if ($legacy.State -ne 'Disabled' -or $legacy.Settings.Enabled) { throw 'Tarea 4.2 activa.' }
}

function Get-TextHash([string]$Path) {
    $contents = [IO.File]::ReadAllText($Path).Replace("`r`n", "`n")
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($contents))).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}

function Read-Health([bool]$ExpectPhaseE) {
    $deadline = [DateTime]::UtcNow.AddSeconds(35)
    $ready = $false
    do {
        try {
            $root = Invoke-RestMethod 'http://127.0.0.1:8000/' -TimeoutSec 4
            if ($root.status -eq 'ok' -and $root.environment -eq 'production') { $ready = $true; break }
        } catch {}
        Start-Sleep -Seconds 1
    } while ([DateTime]::UtcNow -lt $deadline)
    if (-not $ready) { throw 'FastAPI no responde en el puerto local 8000.' }
    $public = 'https://100-30-4-62.nip.io'
    $health = Invoke-RestMethod "$public/health/database" -TimeoutSec 12
    $contract = Invoke-RestMethod "$public/openapi.json" -TimeoutSec 12
    $voice = Invoke-RestMethod "$public/voice/health" -TimeoutSec 12
    $phase = $null -ne $contract.paths.PSObject.Properties['/plataforma/vehiculos/{vehicle}/armado']
    if ($health.database -ne 'available' -or $voice.status -ne 'ok' -or $phase -ne $ExpectPhaseE) {
        throw 'El contrato o la salud HTTPS no coinciden con el release esperado.'
    }
    Assert-Inhibited
}

function Start-Backend {
    Assert-Inhibited
    Enable-ScheduledTask -TaskName $taskName -TaskPath '\' | Out-Null
    Start-ScheduledTask -TaskName $taskName -TaskPath '\'
}

function Stop-Backend {
    & (Join-Path $release 'deploy\cutover\control.ps1') -Operation Hold -Approve 'INHIBIR-4.3'
    Assert-Inhibited
}

function Restore-Backup([string]$Snapshot) {
    foreach ($name in $files) {
        $saved = Join-Path $Snapshot $name
        $target = Join-Path $release $name
        if (Test-Path -LiteralPath $saved -PathType Leaf) { Copy-Item -LiteralPath $saved -Destination $target -Force }
        elseif ($name -eq 'app/platform43/physical_e.py') {
            if (Test-Path -LiteralPath $target -PathType Leaf) { Remove-Item -LiteralPath $target }
        } else { throw "Falta respaldo de $name." }
    }
}

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Ejecuta Windows PowerShell como administrador en EC2.'
}
Assert-Inhibited
$task = Get-ScheduledTask -TaskName $taskName -TaskPath '\'
$script = Join-Path $release 'deploy\cutover\run43.ps1'
$arguments = '-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{0}"' -f $script
if (@($task.Actions).Count -ne 1 -or $task.Actions[0].WorkingDirectory -ne $release -or
    $task.Actions[0].Arguments -ne $arguments -or -not (Test-Path -LiteralPath $script -PathType Leaf) -or
    -not (Test-Path -LiteralPath (Join-Path $state 'sql-verified.json') -PathType Leaf)) {
    throw 'La tarea no corresponde al release 4.3 esperado.'
}

if ($Operation -eq 'Rollback') {
    $saved = (Resolve-Path -LiteralPath $BackupDirectory).Path
    if (-not $saved.StartsWith($backupRoot + '\', [StringComparison]::OrdinalIgnoreCase) -or
        -not (Test-Path -LiteralPath (Join-Path $saved 'phase-e-backup.json') -PathType Leaf)) {
        throw 'Elige un respaldo de Fase E creado por este instalador.'
    }
    Stop-Backend
    Restore-Backup $saved
    Start-Backend
    Read-Health $false
    Write-Output 'Reversion confirmada. El despacho sigue inhibido.'
    return
}

if ($Operation -in @('UpdateDuration', 'RollbackDuration')) {
    $relative = 'app\platform43\operations.py'
    $target = Join-Path $release $relative
    $before = '1602bf09f58b10707b2527f8bd6275e2b4c9e5cc46bb5c2d560fcf3d4b33a70b'
    $after = 'ea66bf659e93c73c76209d6013d44a1ea8e19be9dfcb2b04a59fc25aaddc405a'
    $source = Join-Path $PSScriptRoot 'duration\operations.py'
    if ($Operation -eq 'RollbackDuration') {
        $snapshot = (Resolve-Path -LiteralPath $BackupDirectory).Path
        if (-not $snapshot.StartsWith($backupRoot + '\duration-', [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Selecciona el respaldo de duracion informado por el instalador.'
        }
        $source = Join-Path $snapshot $relative
        $before, $after = $after, $before
    }
    if ((Get-TextHash $target) -ne $before -or (Get-TextHash $source) -ne $after) {
        throw 'La copia en EC2 o la preimagen no coincide con la revision esperada.'
    }
    $python = Join-Path $release '.venv\Scripts\python.exe'
    & $python -B -c 'import ast, sys; from pathlib import Path; p = Path(sys.argv[1]); ast.parse(p.read_bytes(), str(p))' $source
    if ($LASTEXITCODE -ne 0) { throw 'No compila el archivo de duracion.' }
    Read-Health $true
    $saved = Join-Path $backupRoot ('duration-' + [guid]::NewGuid().ToString('N'))
    $copy = Join-Path $saved $relative
    New-Item -ItemType Directory -Force (Split-Path -Parent $copy) | Out-Null
    Copy-Item -LiteralPath $target -Destination $copy
    Write-Output "Respaldo: $saved"
    Stop-Backend
    try {
        Copy-Item -LiteralPath $source -Destination $target -Force
        if ((Get-TextHash $target) -ne $after) { throw 'El archivo activo no coincide.' }
        Start-Backend
        Read-Health $true
    } catch {
        Stop-Backend
        Copy-Item -LiteralPath $copy -Destination $target -Force
        Start-Backend
        Read-Health $true
        throw
    }
    Write-Output 'Duracion actualizada con despacho inhibido. API, RDS, OpenAPI y voz verificados.'
    return
}

if ($Operation -in @('UpdateOriginal', 'RollbackOriginal', 'UpdateSupervisedOriginal', 'RollbackSupervisedOriginal')) {
    $expected = @('app/platform43/operations.py', 'app/platform43/physical_e.py', 'app/platform43/sockets.py')
    $supervised = $Operation -in @('UpdateSupervisedOriginal', 'RollbackSupervisedOriginal')
    if ($supervised) { $expected = @('app/platform43/physical_e.py', 'app/platform43/sockets.py') }
    $manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'original.json') -Raw | ConvertFrom-Json
    $payload = Join-Path $PSScriptRoot 'payload'
    $rollback = $Operation -in @('RollbackOriginal', 'RollbackSupervisedOriginal')
    if ($rollback) {
        $payload = (Resolve-Path -LiteralPath $BackupDirectory).Path
        if (-not $payload.StartsWith($backupRoot + '\original-', [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Selecciona el respaldo de DEMO original informado por el instalador.'
        }
    }
    if ($manifest.Count -ne $expected.Count) { throw 'Manifiesto de DEMO original invalido.' }
    $python = Join-Path $release '.venv\Scripts\python.exe'
    foreach ($name in $expected) {
        $entries = @($manifest | Where-Object path -eq $name)
        if ($entries.Count -ne 1) { throw "Falta una entrada unica para $name." }
        $entry = $entries[0]
        $before = $entry.before
        $after = $entry.after
        if ($rollback) { $before, $after = $after, $before }
        $source = Join-Path $payload $name
        if ((Get-TextHash (Join-Path $release $name)) -ne $before -or (Get-TextHash $source) -ne $after) {
            throw "El archivo activo o el paquete difieren para $name."
        }
        & $python -B -c 'import ast, sys; from pathlib import Path; p = Path(sys.argv[1]); ast.parse(p.read_bytes(), str(p))' $source
        if ($LASTEXITCODE -ne 0) { throw "Error de sintaxis en $name." }
    }
    if ((Test-Path -LiteralPath (Join-Path $state 'dispatch.q6.verified')) -or
        (Test-Path -LiteralPath (Join-Path $state 'dispatch.q6.supervised'))) {
        throw 'El permiso fisico de Q6 debe estar ausente durante la instalacion.'
    }
    Read-Health $true
    $saved = Join-Path $backupRoot ('original-' + [guid]::NewGuid().ToString('N'))
    foreach ($name in $expected) {
        $copy = Join-Path $saved $name
        New-Item -ItemType Directory -Path (Split-Path -Parent $copy) -Force | Out-Null
        Copy-Item -LiteralPath (Join-Path $release $name) -Destination $copy
    }
    Write-Output "Respaldo: $saved"
    Stop-Backend
    try {
        foreach ($name in $expected) {
            $source = Join-Path $payload $name
            $target = Join-Path $release $name
            Copy-Item -LiteralPath $source -Destination $target -Force
            if ((Get-TextHash $target) -ne (Get-TextHash $source)) { throw "No se verifico la copia de $name." }
        }
        Start-Backend
        Read-Health $true
    } catch {
        Stop-Backend
        foreach ($name in $expected) {
            Copy-Item -LiteralPath (Join-Path $saved $name) -Destination (Join-Path $release $name) -Force
        }
        Start-Backend
        Read-Health $true
        throw
    }
    Write-Output 'Version verificada. El despacho sigue inhibido.'
    return
}

$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'manifest.json') -Raw | ConvertFrom-Json
$payload = Join-Path $PSScriptRoot 'payload'
foreach ($name in $files) {
    $entry = @($manifest.files | Where-Object path -eq $name)
    if ($entry.Count -ne 1 -or (Get-TextHash (Join-Path $payload $name)) -ne $entry[0].after) {
        throw "El paquete no coincide para $name."
    }
    $target = Join-Path $release $name
    if ($entry[0].before) {
        if ((Get-TextHash $target) -ne $entry[0].before) { throw "La copia en EC2 difiere para $name." }
    } elseif (Test-Path -LiteralPath $target) { throw "Ya existe $name." }
}
$python = Join-Path $release '.venv\Scripts\python.exe'
& $python -m compileall -q (Join-Path $payload 'app')
if ($LASTEXITCODE -ne 0) { throw 'El paquete no compila en el Python de EC2.' }
if ($Operation -eq 'Validate') {
    Read-Health $false
    Write-Output 'Preflight E aprobado. Sin cambios en la tarea ni en el release.'
    return
}

$saved = Join-Path $backupRoot ((Get-Date -Format yyyyMMdd-HHmmss) + '-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $saved | Out-Null
foreach ($name in $files) {
    $target = Join-Path $release $name
    if (Test-Path -LiteralPath $target -PathType Leaf) {
        $copy = Join-Path $saved $name
        New-Item -ItemType Directory -Force (Split-Path -Parent $copy) | Out-Null
        Copy-Item -LiteralPath $target -Destination $copy
    }
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'manifest.json') -Destination (Join-Path $saved 'phase-e-backup.json')
Write-Output "Respaldo: $saved"
Stop-Backend
try {
    foreach ($name in $files) {
        Copy-Item -LiteralPath (Join-Path $payload $name) -Destination (Join-Path $release $name) -Force
    }
    Start-Backend
    Read-Health $true
} catch {
    Stop-Backend
    Restore-Backup $saved
    Start-Backend
    Read-Health $false
    throw "Fase E revertida. $($_.Exception.Message)"
}
Write-Output 'Fase E instalada con despacho inhibido. API, RDS, OpenAPI y voz verificados.'
