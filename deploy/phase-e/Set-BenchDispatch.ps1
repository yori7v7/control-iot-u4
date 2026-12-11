param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Check', 'Enable', 'Inhibit', 'EnableOriginal', 'DisableOriginal')]
    [string]$Operation,
    [string]$Approval,
    [switch]$OperatorOnSite
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
[System.Net.WebRequest]::DefaultWebProxy = $null
$state = 'C:\ProgramData\VehiculoIoT\Cutover43'
$release = Join-Path $state 'release'
$marker = Join-Path $state 'dispatch.enabled'
$originalMarker = Join-Path $state 'dispatch.q6.supervised'
$control = Join-Path $release 'deploy\cutover\control.ps1'
$launch = Join-Path $release 'deploy\cutover\run43.ps1'
$taskName = 'VehiculoIoT-FastAPI-43'
$expectedE = @{
    'app/platform43/auth.py' = '072e907d06152791315d1f2ffad7c599501b0e916dd5f0ccdb3476353f5b803d'
    'app/platform43/demos.py' = '6055476d380acf51587ed720c621bf451a4b972f34c2e75ee7131e63f5797f93'
    'app/platform43/operations.py' = '8f267f39b4fd502cd3524617522672af590daa291263010f917eb679b22909d6'
    'app/platform43/sockets.py' = '34c771864b6fb79d55a9477663f58abaf0bbac8c6457cfa347487302179636a3'
    'app/platform43/physical_e.py' = 'b6ba9e29e7c52492e58e89993edde6558125e83fe7751663be24fb98f5152161'
}

function Confirm-Task {
    $task = Get-ScheduledTask -TaskName $taskName -TaskPath '\'
    $arguments = '-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{0}"' -f $launch
    if (@($task.Actions).Count -ne 1 -or $task.Actions[0].WorkingDirectory -ne $release -or
        $task.Actions[0].Arguments -ne $arguments -or -not (Test-Path -LiteralPath $launch -PathType Leaf) -or
        -not (Test-Path -LiteralPath $control -PathType Leaf)) {
        throw 'Tarea 4.3 o release inesperado.'
    }
    $legacy = Get-ScheduledTask -TaskName 'VehiculoIoT-FastAPI' -TaskPath '\'
    if ($legacy.Settings.Enabled -or $legacy.State -ne 'Disabled') { throw 'La tarea 4.2 sigue habilitada.' }
    return $task
}

function Confirm-Release {
    $manifest = Get-Content -LiteralPath (Join-Path $release 'release-manifest.json') -Raw | ConvertFrom-Json
    if ($manifest.product -ne 'vehiculo-iot-api-4.3' -or -not $manifest.files) { throw 'Manifiesto 4.3 invalido.' }
    foreach ($entry in $manifest.files.PSObject.Properties) {
        if ($entry.Name -notmatch '^[a-zA-Z0-9_.-]+(/[a-zA-Z0-9_.-]+)*$' -or ($entry.Name -split '/') -contains '..') {
            throw 'Ruta invalida en el manifiesto.'
        }
        if ($expectedE.ContainsKey($entry.Name)) { continue }
        if ((Get-FileHash -LiteralPath (Join-Path $release $entry.Name)).Hash -ne $entry.Value) {
            throw "Cambio no aprobado en $($entry.Name)."
        }
    }
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        foreach ($name in $expectedE.Keys) {
            $content = [IO.File]::ReadAllText((Join-Path $release $name)).Replace([string][char]13 + [char]10, [string][char]10)
            $actual = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($content))).Replace('-', '')
            if ($actual -ne $expectedE[$name]) { throw "El archivo E no coincide: $name." }
        }
    } finally { $sha.Dispose() }
}

function Confirm-Unit {
    $python = Join-Path $release '.venv\Scripts\python.exe'
    Set-Location -LiteralPath $release
    @'
from pathlib import Path
import sys
sys.path.insert(0, str(Path.cwd()))
from scripts.launch_cutover43 import configure
configure(dispatch=False)
from app.config.settings import get_settings
from app.database.connection import MySQLDatabase
with MySQLDatabase(get_settings()).transaction(read_only=True) as db, db.cursor() as cursor:
    cursor.execute("SELECT vehiculo, serie FROM iot_unidad WHERE dispositivo IS NOT NULL")
    devices = [(row["vehiculo"], row["serie"]) for row in cursor.fetchall()]
    if devices != [(1, "RC-IOT-001")]:
        raise SystemExit("Debe haber una sola unidad con credencial: unidad 1, RC-IOT-001.")
'@ | & $python -B -P -
    if ($LASTEXITCODE -ne 0) { throw 'No se confirmo que el despacho quedara limitado a la unidad 1.' }
}

function Confirm-Health {
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    $local = $null
    do {
        try {
            $local = Invoke-RestMethod 'http://127.0.0.1:8000/' -TimeoutSec 3
            if ($local.status -eq 'ok' -and $local.environment -eq 'production') { break }
        } catch {}
        Start-Sleep -Seconds 1
    } while ([DateTime]::UtcNow -lt $deadline)
    if (-not $local -or $local.status -ne 'ok' -or $local.environment -ne 'production') { throw 'FastAPI local no responde.' }
    $contract = Invoke-RestMethod 'https://100-30-4-62.nip.io/openapi.json' -TimeoutSec 10
    if (-not $contract.paths.PSObject.Properties['/plataforma/vehiculos/{vehicle}/armado']) {
        throw 'El contrato HTTPS no es Fase E.'
    }
    $db = Invoke-RestMethod 'https://100-30-4-62.nip.io/health/database' -TimeoutSec 10
    if ($db.database -ne 'available') { throw 'RDS no disponible.' }
}

function Inhibit-Bench {
    if (Test-Path -LiteralPath $originalMarker) { Remove-Item -LiteralPath $originalMarker }
    & $control -Operation Hold -Approve 'INHIBIR-4.3'
    if (Test-Path -LiteralPath $marker) { throw 'El marcador de despacho sigue presente.' }
    Enable-ScheduledTask -TaskName $taskName -TaskPath '\' | Out-Null
    Start-ScheduledTask -TaskName $taskName -TaskPath '\'
    Confirm-Health
    Write-Output 'Despacho inhibido y API 4.3 disponible.'
}

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Ejecuta Windows PowerShell como administrador en EC2.'
}
$task = Confirm-Task
if ($Operation -eq 'Inhibit') { Inhibit-Bench; return }
if ($Operation -eq 'DisableOriginal') {
    if (Test-Path -LiteralPath $originalMarker) { Remove-Item -LiteralPath $originalMarker }
    Write-Output 'Autorizacion fisica de Q6 revocada.'
    return
}
if ($Operation -eq 'EnableOriginal') {
    if ($Approval -cne 'PRUEBA-Q6-UNIDAD-1' -or -not $OperatorOnSite -or $task.State -ne 'Running' -or
        -not (Test-Path -LiteralPath $marker -PathType Leaf)) {
        throw 'Q6 requiere despacho supervisado, operador presente y autorizacion expresa.'
    }
    Confirm-Release
    Confirm-Health
    [IO.File]::WriteAllText($originalMarker, [DateTime]::UtcNow.ToString('o'))
    Write-Output 'Q6 habilitada durante 10 minutos para el comprador que arme el control de la unidad 1.'
    return
}
if ($task.State -ne 'Running' -or (Test-Path -LiteralPath $marker)) { throw 'Requiere 4.3 activo con despacho inhibido.' }
if ($Operation -eq 'Enable' -and ($Approval -cne 'PRUEBA-E-UNIDAD-1' -or -not $OperatorOnSite)) {
    throw 'Faltan la autorizacion y el operador presente.'
}
if (-not (Test-Path -LiteralPath (Join-Path $state 'sql-verified.json') -PathType Leaf)) { throw 'Falta comprobante SQL.' }
if ((Get-ScheduledTask -TaskName 'VehiculoIoT-Caddy' -TaskPath '\').State -ne 'Running') { throw 'Caddy no esta activo.' }
Confirm-Release
Confirm-Unit
Confirm-Health
if ($Operation -eq 'Check') {
    Write-Output 'Unidad 1 exclusiva, release E verificado y despacho inhibido.'
    return
}

try {
    & $control -Operation Hold -Approve 'INHIBIR-4.3'
    $permit = [IO.File]::Open($marker, [IO.FileMode]::CreateNew)
    $permit.Dispose()
    Enable-ScheduledTask -TaskName $taskName -TaskPath '\' | Out-Null
    Start-ScheduledTask -TaskName $taskName -TaskPath '\'
    if (-not (Test-Path -LiteralPath $marker)) { throw 'No se confirma el permiso de despacho.' }
    Confirm-Health
    Write-Output 'Despacho habilitado para la prueba supervisada. Confirma el ACK firmado y arma CONTROL desde el comprador de la unidad 1.'
} catch {
    $failure = $_
    Inhibit-Bench
    throw $failure
}
