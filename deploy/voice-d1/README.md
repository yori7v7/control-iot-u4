# Fase D.1 · Actualización del auxiliar de voz

> Histórico. La instalación de D.1 documenta la habilitación inicial del servicio de voz. El uso vigente se describe en la [guía de CONTROL](../../assets/docs/5.4/integracion-control.md#uso-físico-y-voz).

El candidato aplica `duration.patch` sobre la revisión estable `9b05544c07d85b5a7811e058f2d8b6290ada6f3a` de 5.3. Solo cambia `backend/schemas.py`. El validador extrae un único complemento de tiempo al inicio, en medio o al final de la instrucción. Mantiene la transcripción original, la clasificación de GPT-OSS y las comprobaciones de coincidencia, catálogo activo y duración. Se conservan los límites de 500–1000 ms para dirección en Académico y 500–10000 ms en Extendido, con 5000 ms por omisión en este último modo. Las dos direcciones de sentido contrario, la coordinación de ejes y los 13 códigos mantienen sus reglas y permisos.

`POST /voice/interpret` recibe multipart con `audio`, `proveedor=groq` y `modo=academico|extendido`. El auxiliar exige el bearer de un comprador con permiso para la unidad 1 y comprueba su catálogo. Devuelve `valido`, `transcripcion`, `codigo` y `duracion_ms`. El origen público autorizado es `https://yori7v7.github.io`. Caddy publica `/voice/health` y `/voice/interpret`, y el OpenAPI de voz se consulta en el loopback de EC2. El paquete conserva Caddy, el entorno virtual, la tarea programada y el archivo privado `.env`.

## PC de trabajo · PowerShell

Genera el paquete desde CONTROL, con la copia de 5.3 disponible. Esta operación es local y usa solo archivos versionados de 5.3. Elige un directorio de salida nuevo.

```powershell
Set-Location 'C:\Users\alf13\Documents\control-iot-u4-5-4'
$paquete = Join-Path $env:USERPROFILE 'Downloads\voz-d1-ec2'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\deploy\voice-d1\New-VoiceD1Bundle.ps1 `
  -SourceRepo 'C:\Users\alf13\Documents\practica-5-3-ia-iot' -OutputDirectory $paquete
```

La carpeta contiene el ZIP, su SHA-256, el manifiesto de la revisión base y los scripts de comprobación y actualización. Si se usa el paquete ya generado en `.cache`, se puede omitir este paso.

## EC2 Windows · PowerShell como administrador

Copia la carpeta completa por tu canal administrativo habitual a `C:\ProgramData\IoTVoiceControl\incoming\voz-d1-ec2`. Este comando compara los archivos instalados con la revisión base, verifica el ZIP y las dependencias y ejecuta comprobaciones offline en staging. La tarea continúa en ejecución. Si hay diferencias de versión, comparte el nombre del archivo reportado, sin enviar `.env` ni credenciales.

```powershell
Set-Location 'C:\ProgramData\IoTVoiceControl\incoming\voz-d1-ec2'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Apply-VoiceD1.ps1 -ValidateOnly
```

**Solo después de autorizar el cambio**, ejecuta la actualización desde esa misma terminal. El actualizador estable guarda el respaldo y la huella de las rutas antes de detener brevemente la tarea `IoTVoiceControl`. Comprueba el reinicio, HTTPS y el contrato en loopback. Si falla después de copiar, intenta restablecer el respaldo y verificarlo automáticamente. Conserva la ruta de respaldo que imprime.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Apply-VoiceD1.ps1
Invoke-RestMethod 'http://127.0.0.1:8001/voice/health' -TimeoutSec 8
Invoke-RestMethod 'https://100-30-4-62.nip.io/voice/health' -TimeoutSec 12
```

Para revertir desde la misma terminal, pega la ruta completa impresa por el actualizador. La reversión restaura los archivos del auxiliar y comprueba el listener y las rutas HTTPS.

```powershell
$respaldo = Read-Host 'Ruta de respaldo impresa por la actualización'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Update-VoiceAux.ps1 -RollbackFrom $respaldo
```

## Verificación con micrófono

Abre [CONTROL Beta](https://yori7v7.github.io/control-iot-u4/gemelo-beta/). En **Acceso**, inicia sesión como comprador autorizado para la unidad 1, y después selecciona **Voz → Extendido** en Control. Graba «Avanza durante diez segundos a la izquierda», pulsa **Interpretar audio** y comprueba que la transcripción y la propuesta indiquen **Avanzar a la izquierda · 10000 ms**. Confirma una vez antes de que venza la cuenta regresiva. La orden mueve solo el gemelo. Usa **DETENER** para cancelar o repite con «Retrocede durante tres segundos hacia la derecha» si hace falta una segunda muestra. **Comprobar servicio** consulta `/voice/health` sin consumir cuota. No compartas la contraseña, el bearer ni la clave del proveedor.
