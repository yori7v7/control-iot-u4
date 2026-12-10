[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$SourceRepo,
    [Parameter(Mandatory)][string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
$source = (Resolve-Path -LiteralPath $SourceRepo).Path
$revision = '9b05544c07d85b5a7811e058f2d8b6290ada6f3a'
$payload = @('backend/access.py', 'backend/audio.py', 'backend/main.py', 'backend/providers.py',
    'backend/schemas.py', 'backend/requirements.txt', 'frontend/assets/phrases.json')
$upstreamScripts = @('deploy/Update-VoiceAux.ps1', 'deploy/Test-VoiceRoutes.ps1')
if (Test-Path -LiteralPath $OutputDirectory) { throw 'Selecciona un directorio de salida nuevo.' }

Add-Type -AssemblyName System.IO.Compression.FileSystem
$staging = Join-Path ([IO.Path]::GetTempPath()) ('voice-d1-' + [guid]::NewGuid().ToString('N'))
$baselineZip = "$staging.zip"
& git -C $source archive --format=zip "--output=$baselineZip" $revision -- @($payload + $upstreamScripts)
if ($LASTEXITCODE -ne 0) { throw 'No se pudo extraer la revisión estable de 5.3.' }
[IO.Compression.ZipFile]::ExtractToDirectory($baselineZip, $staging)

$before = [ordered]@{}
foreach ($file in $payload) { $before[$file] = (Get-FileHash -LiteralPath (Join-Path $staging $file)).Hash }
$patch = Join-Path $PSScriptRoot 'duration.patch'
& git -C $staging apply --check $patch
if ($LASTEXITCODE -ne 0) { throw 'El parche no coincide con la revisión estable.' }
& git -C $staging apply $patch
if ($LASTEXITCODE -ne 0) { throw 'No se pudo aplicar el parche al paquete local.' }
$changed = @($payload | Where-Object { (Get-FileHash -LiteralPath (Join-Path $staging $_)).Hash -ne $before[$_] })
if ($changed.Count -ne 1 -or $changed[0] -ne 'backend/schemas.py') { throw 'El cambio debe limitarse a schemas.py.' }

$dest = (New-Item -ItemType Directory -Path $OutputDirectory).FullName
$bundle = Join-Path $dest 'iot-voice-ec2.zip'
$archive = [IO.Compression.ZipFile]::Open($bundle, [IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($file in $payload) {
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $staging $file), $file) | Out-Null
    }
} finally { $archive.Dispose() }
(Get-FileHash -LiteralPath $bundle).Hash | Set-Content -LiteralPath "$bundle.sha256" -Encoding ASCII
@{ baseline = $revision; files = $before } | ConvertTo-Json -Depth 4 |
    Set-Content -LiteralPath (Join-Path $dest 'baseline.json') -Encoding UTF8
foreach ($file in $upstreamScripts) { Copy-Item -LiteralPath (Join-Path $staging $file) -Destination $dest }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Apply-VoiceD1.ps1') -Destination $dest
Write-Output "Paquete: $dest"
Write-Output "SHA-256: $((Get-FileHash -LiteralPath $bundle).Hash)"
