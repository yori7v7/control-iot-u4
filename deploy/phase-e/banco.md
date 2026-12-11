# Fase E · Prueba integral de RC-IOT-001

> Histórico. Los pasos de banco y bloqueos especiales de Q6 corresponden a candidatos anteriores. El [producto final](../../README.md#catálogo-físico) trata DEMO_ORIGINAL como auxiliar ordinario y mantiene la limitación de parada mecánica al perder enlace.

La prueba se realiza con un operador frente al equipo, área despejada y acceso inmediato al corte de alimentación. El ESP8266 ya tiene el firmware y la credencial de la unidad 1. Q6 permanece bloqueada.

## Estado de DEMO_ORIGINAL

El operador observó aproximadamente 15 segundos de secuencia autónoma y pudo interrumpirla con CLAXON desde el mando original. Falta evidencia física de la parada por DETENER IoT o pérdida de enlace.

El firmware de producción recibe Q6 mediante el canal firmado y aplica un único pulso nominal de 300 ms. El comprador usa el mismo armado y turno que para los demás auxiliares. DETENER y el watchdog solicitan la cancelación mediante CLAXON con una transición por cero. La simulación, el registro lógico con despacho inhibido y los visores utilizan el mismo código 64. Las DEMOS programadas conservan su contrato.

## Actualización de duración

El POST de movimientos ya admite modalidad y duración. La actualización valida el plazo con los límites instalados y publica la duración autorizada en el evento WSS de registro lógico. Los clientes antiguos todavía pueden registrar órdenes sin plazo. En ese caso MONITOREO muestra el evento. Para control físico, ambas ventanas usan la duración de la trama asociada al ACK firmado y muestran la pose estimada.

El paquete de la laptop debe contener el instalador, el script de despacho y la copia de `duration/operations.py` con el parche aplicado. En EC2, el instalador comprueba el hash de la preimagen y guarda un respaldo antes de sustituir ese archivo.

~~~powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File $instalador -Operation UpdateDuration
powershell.exe -NoProfile -ExecutionPolicy Bypass -File $despacho -Operation Check
~~~

Para revertir, con el despacho inhibido, usa `-Operation RollbackDuration -BackupDirectory` con la ruta de respaldo que imprimió el instalador.

## Terminal 1 · EC2 por RDP · Windows PowerShell como administrador

Con autorización expresa y el operador al lado del equipo, habilita el despacho de la unidad 1. Después del reinicio espera la reconexión WSS y el STOP firmado en COM4. El transmisor y el montacargas pueden permanecer apagados hasta que arranque esa comprobación.

~~~powershell
$despacho = 'C:\ProgramData\VehiculoIoT\Cutover43\incoming\duration-e\Set-BenchDispatch.ps1'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File $despacho -Operation Enable -Approval 'PRUEBA-E-UNIDAD-1' -OperatorOnSite
~~~

## Laptop · comprador y COM4

Abre dos ventanas visibles lado a lado con la misma cuenta del comprador y selecciona **RC-IOT-001 · Unidad 1** y **Control físico** en ambas. Deja MONITOREO en **Solo observación**. Arma solo CONTROL cuando el ESP muestre el STOP firmado y la interfaz muestre **ACK firmado**. Deja abierta la terminal del monitor serie para observar cualquier desconexión o reconexión.

1. Enciende el transmisor y el vehículo. En el área despejada comprueba DETENER, un avance breve, STOP inmediato y el ACK en ambas ventanas.
2. Con recorrido libre, mantén una dirección hasta que venza el plazo de cinco segundos. Comprueba que se detenga sin reiniciar mientras la entrada siga sostenida. Suelta antes de una nueva orden.
3. Con margen para detener el montacargas, comienza un movimiento y corta el enlace del ESP8266 con AWS sin quitar su USB. Observa que se detenga y que la interfaz desarme. Restablece el enlace, espera STOP firmado y comprueba que permanece detenido hasta habilitarlo manualmente de nuevo. Registra el tiempo observado si dispones de una referencia medible.
4. Comprueba las ocho direcciones, LUCES, VELOCIDAD y CLAXON. Usa las cuatro modalidades y observa cada orden y su ACK en las dos ventanas. Confirma el movimiento físico por observación directa. Prueba un recorrido guardado solo después de comprobar la parada. El comando físico 64 queda pendiente de un método de cancelación fiable.

Si el montacargas continúa desplazándose tras STOP, corta la alimentación de inmediato. Al cerrar la prueba, suelta las entradas, pulsa DETENER, apaga el montacargas y el transmisor e inhibe el despacho en **Terminal 1 de EC2, como administrador**.

~~~powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File $despacho -Operation Inhibit
~~~
