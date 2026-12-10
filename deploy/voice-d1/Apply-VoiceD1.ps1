[CmdletBinding()]
param(
    [switch]$ValidateOnly,
    [string]$Root = 'C:\ProgramData\IoTVoiceControl'
)

$ErrorActionPreference = 'Stop'
$baseline = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'baseline.json') -Raw | ConvertFrom-Json
$payload = @('backend/access.py', 'backend/audio.py', 'backend/main.py', 'backend/providers.py',
    'backend/schemas.py', 'backend/requirements.txt', 'frontend/assets/phrases.json')
foreach ($file in $payload) {
    $expected = $baseline.files.PSObject.Properties[$file].Value
    $actual = (Get-FileHash -LiteralPath (Join-Path $Root $file)).Hash
    if ($actual -ne $expected) { throw "La instalación no coincide con $($baseline.baseline) en $file. Revisa la revisión instalada antes de aplicar." }
}

$updater = Join-Path $PSScriptRoot 'Update-VoiceAux.ps1'
$bundle = Join-Path $PSScriptRoot 'iot-voice-ec2.zip'
& $updater -Bundle $bundle -Root $Root -ValidateOnly:$ValidateOnly
