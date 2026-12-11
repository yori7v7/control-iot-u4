# Fase E · RC-IOT-001

> Histórico. Este documento conserva las instrucciones del candidato inicial de Fase E. La versión instalada de cierre es `aac24df`. El uso y las protecciones vigentes se describen en el [README de CONTROL](../../README.md).

El candidato usa la unidad física **ID 1** y la sesión de su comprador. El checkpoint de registro lógico es `ac650f7`. El parche parte del backend 4.3 `4561b8aee97587b4eb77c17bb09692e6f1ca861f`. Aplica sobre los archivos verificados del release instalado. El instalador conserva RDS, Caddy, TLS, el auxiliar de voz, las credenciales y las tareas programadas.

## Contrato y parada

4.3 ya protege el WSS de navegador con tickets y el WSS de dispositivo con una credencial individual. El firmware 4.3 de referencia usa el 74HC595 y el circuito soldado, rechaza el estado inicial como orden y libera las salidas al perder el enlace. Su contrato individual carece de duración y ACK. 55-H verificó HMAC mutuo, un STOP inicial y el rechazo de tramas obsoletas en banco virtual. 55-I documentó el cierre seguro por desconexión y el incidente de desfase de reloj. 55-K congeló variantes de admisión y control virtual fuera de AWS. La Fase E conserva la separación de canales y aplica un protocolo firmado a la ruta de dispositivo instalada.

| Evidencia | Significado en CONTROL y MONITOREO |
| --- | --- |
| Publicación de movimiento | FastAPI registró la orden en RDS |
| Despachado | FastAPI escribió la orden firmada al canal de dispositivo |
| ACK del dispositivo | El ESP8266 reportó que aplicó la salida o que la llevó a cero |
| Pose estimada | Animación del gemelo disparada por el ACK correlacionado |
| Movimiento físico | Comprobación del operador en el montacargas |

El turno físico pertenece a una sola sesión compradora. Requiere WSS autenticado, STOP inicial firmado y renovación, y se cancela al desaparecer el último WSS de la sesión o al perder permisos. El ESP8266 valida el tiempo, el identificador de sesión de dispositivo, la secuencia y la firma. Un temporizador independiente del bucle de red lleva el registro a cero al vencer la orden o al faltar el pulso de control. La pérdida de ese pulso durante un movimiento invalida el canal. La reconexión requiere otro STOP inicial y un armado explícito.

Los ocho códigos direccionales tienen un máximo de 5000 ms para mando, gestos y sensores y de 10000 ms para voz. Los auxiliares tienen pulsos físicos de hasta 300 ms. Las DEMOS programadas conservan su contrato. El código 64 usa el catálogo efectivo, la sesión, el turno y el armado ordinarios. Con el firmware compatible y el canal firmado activo, cada orden aplica un pulso de 300 ms. El firmware evita nuevos pulsos mientras la demostración está en curso. DETENER y el watchdog solicitan la cancelación mediante CLAXON. El ACK acredita lo reportado por el ESP8266. La parada mecánica al perder el enlace permanece sin confirmar.

Las prácticas 5.1, 5.2 y 5.3 abren el mismo CONTROL físico embebido desde su visor compartido, con la modalidad propia preseleccionada. El control embebido conserva los permisos y el turno exclusivo del comprador. Cerrar el panel solicita DETENER y desarma el control.

El pulso eléctrico Q6 dura **300 ms** y se envía una sola vez. La secuencia autónoma del montacargas dura aproximadamente **15 s** según la observación del operador. Todos los visores estiman **15 000 ms**, con tres ciclos de elevación y descenso del carro portahorquillas de cinco segundos cada uno y amplitud visual de 10 mm. El ACK firmado correlacionado fija el inicio de la estimación física. En registro lógico se usa el instante del evento WSS y en simulación se usa el reloj local. DETENER interrumpe la estimación de inmediato. La altura representa una animación y carece de telemetría física.

## Terminal 1 · EC2 · Windows PowerShell como administrador

Con el montacargas y el transmisor apagados, copia el paquete con la unidad C de la laptop redirigida en RDP y ejecuta la verificación de solo lectura.

```powershell
$origin = '\\tsclient\C\Users\alf13\Documents\control-iot-u4-5-4\.cache\phase-e\phase-e-ec2.zip'
$destination = 'C:\ProgramData\VehiculoIoT\Cutover43\incoming\phase-e'
New-Item -ItemType Directory -Path $destination -Force | Out-Null
Expand-Archive -LiteralPath $origin -DestinationPath $destination -Force
Set-Location -LiteralPath $destination
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Apply-PhaseE.ps1 -Operation Validate
```

Una vez autorizada e iniciada la ventana de instalación, este comando respalda las preimágenes, instala solo el delta y verifica la salud pública con el despacho inhibido. En caso de fallo intenta restaurar la copia anterior.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Apply-PhaseE.ps1 -Operation Install
```

Para revertir con la ruta de respaldo informada por el instalador, mantén el despacho inhibido.

```powershell
$snapshot = Read-Host 'Ruta completa del respaldo Phase E informado al instalar'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Apply-PhaseE.ps1 -Operation Rollback -BackupDirectory $snapshot
```

## Terminal 2 · Laptop · PowerShell normal

El sketch preparado es `.cache\phase-e\firmware\Excavadora_IoT_AWS\Excavadora_IoT_AWS.ino`. Para compilarlo se necesita el `Platform43Secrets.h` vigente y privado de la **unidad 1**. Si solo existen encabezados de laboratorio, solicita aprovisionamiento antes de compilar el binario del dispositivo. No abras ni pegues la credencial en la conversación.

```powershell
Set-Location -LiteralPath 'C:\Users\alf13\Documents\control-iot-u4-5-4'
$sketch = (Resolve-Path -LiteralPath '.cache\phase-e\firmware\Excavadora_IoT_AWS').Path
$privateHeader = Read-Host 'Ruta del Platform43Secrets.h vigente de la unidad 1'
Copy-Item -LiteralPath $privateHeader -Destination (Join-Path $sketch 'Platform43Secrets.h')
$arduino = Join-Path $env:LOCALAPPDATA 'Programs\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe'
$out = Join-Path (Split-Path -Parent $sketch) 'build-device'
& $arduino compile --fqbn esp8266:esp8266:nodemcuv2 --build-property 'compiler.cpp.extra_flags=-DIOT43_PHASE_E' --output-dir $out $sketch
if ($LASTEXITCODE -ne 0) { throw 'Compilacion fallida.' }
& $arduino board list
$port = Read-Host 'Puerto COM del NodeMCU conectado por USB con el transmisor y el montacargas apagados'
& $arduino upload --fqbn esp8266:esp8266:nodemcuv2 --port $port --input-dir $out $sketch
if ($LASTEXITCODE -ne 0) { throw 'La carga fallo.' }
& $arduino monitor --port $port --config baudrate=115200
```

Con el montaje validado y el transmisor y el montacargas apagados, comprueba el arranque serie y el `STOP firmado`. En la beta, la unidad 1 debe mostrar **ACK firmado · despacho inhibido**. La prueba de trayectoria se hace con autorización expresa, en un área despejada y con corte de alimentación al alcance del operador.

Sigue el [procedimiento de prueba integral de la unidad 1](banco.md) para verificar el vencimiento, la pérdida de conexión y el cierre con despacho inhibido.

Al abrir dos ventanas usa el comprador y la misma unidad **RC-IOT-001 / ID 1**. Arma solo CONTROL. Deja MONITOREO abierto para comprobar la misma orden, despacho y ACK. La pérdida de red o el cambio de sesión requieren volver a armar. La prueba física y la verificación de cancelación de Q6 son evidencias de banco separadas de las compilaciones o los acuses.
