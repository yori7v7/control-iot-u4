# Fase E · Banco de la unidad 1

Mantén apagados el transmisor y el montacargas durante todo el banco. Alimenta únicamente el ESP8266 y el circuito 74HC595. El código 64 (Q6) queda fuera de estas pruebas.

## Con el despacho inhibido

1. Conecta el instrumento de medición a GND del 74HC595 y comprueba Q0–Q7. Reinicia el ESP8266 y espera el STOP firmado. Registra las salidas que quedaron en nivel bajo. El multímetro comprueba el estado estacionario. Para observar pulsos transitorios al arranque, usa un analizador lógico u osciloscopio.
2. En **CONTROL**, entra como comprador y selecciona **RC-IOT-001 · Unidad 1** y **Control físico**. Confirma **ACK firmado · despacho inhibido** y el botón de habilitación desactivado.
3. En **Terminal 1 de EC2 por RDP, Windows PowerShell como administrador**, copia el script de banco y ejecuta el preflight de solo lectura.

~~~powershell
$ErrorActionPreference = 'Stop'
$repo = '\\tsclient\C\Users\alf13\Documents\control-iot-u4-5-4'
$state = 'C:\ProgramData\VehiculoIoT\Cutover43'
$bench = Join-Path $state 'incoming\phase-e\Set-BenchDispatch.ps1'
Copy-Item -LiteralPath (Join-Path $repo 'deploy\phase-e\Set-BenchDispatch.ps1') -Destination $bench -Force
powershell.exe -NoProfile -ExecutionPolicy Bypass -File $bench -Operation Check
~~~

Comparte la medición y solicita autorización expresa para habilitar el despacho **solo en banco**. La verificación limita el despacho a la unidad 1 y comprueba el release E y la salud del servicio. El armado del comprador se realiza manualmente en CONTROL.

## Con autorización de banco

El operador debe permanecer junto al circuito con el transmisor y el montacargas apagados. En **Terminal 1 de EC2, con privilegios de administrador**, se usa el mismo script con la operación autorizada:

~~~powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File $bench -Operation Enable -Approval 'BANCO-E-UNIDAD-1' -ZeroMeasured -OperatorOnSite
~~~

En la **laptop**, abre CONTROL y MONITOREO en dos ventanas visibles. En ambas inicia sesión como comprador y selecciona la unidad 1 en **Control físico**. Confirma la reconexión y el STOP firmado del ESP8266 tras el reinicio del servicio. Habilita el control solo en CONTROL. MONITOREO permanece en observación.

| Prueba | Acción | Evidencia esperada |
| --- | --- | --- |
| Dirección y STOP | Mantén flecha arriba. Comprueba Q0 en alto. Suelta la tecla y pulsa DETENER si hace falta. | Q0–Q7 vuelven a nivel bajo. MONITOREO muestra el ACK de la dirección y el de STOP en la unidad 1. |
| Resto de salidas | Prueba retroceso, izquierda y derecha por separado. Pulsa LUCES, VELOCIDAD y CLAXON de uno en uno. | Respectivamente suben Q1, Q2, Q3, Q4, Q5 y Q7. Los auxiliares duran hasta 300 ms, por lo que conviene registrar la señal. Q6 permanece en bajo. |
| Vencimiento | Mantén flecha arriba durante más de 5 s. Después suelta la tecla. | La salida cae al vencer la orden y queda en cero mientras siga la pulsación vencida. Los 5 s corresponden al límite nominal desde la aplicación de la orden. |
| Watchdog | Durante una nueva dirección sostenida, interrumpe el camino del ESP a AWS sin quitar el USB ni desconectar su asociación Wi-Fi. | El registrador muestra el retorno de Q0 a bajo. El plazo nominal del firmware es 1,05 s desde la última renovación válida. Registra también el tiempo medido desde el corte. |
| Reconexión | Restablece la red y suelta todos los mandos. Espera el STOP firmado y observa el estado de armado. | Q0–Q7 permanecen en bajo. CONTROL requiere habilitación manual y una orden nueva. |

Si alguna salida permanece en alto, corta la alimentación de control. Para cerrar el banco o revertir el permiso, vuelve a **Terminal 1 de EC2, como administrador**, y ejecuta:

~~~powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File $bench -Operation Inhibit
~~~

Presenta los resultados eléctricos antes de una prueba con transmisor y vehículo encendidos. La prueba física posterior se realiza con autorización separada, en área despejada y con corte de alimentación al alcance. Valida primero un avance breve y STOP, y confirma las mismas evidencias en CONTROL y MONITOREO de la unidad 1. El recorrido privado «DEMO RC - Prueba 4.3» tiene cuatro pasos y queda para después de aprobar órdenes individuales.
