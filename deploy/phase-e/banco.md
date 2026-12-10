# Fase E · Prueba integral de RC-IOT-001

La prueba se realiza con un operador frente al equipo, área despejada y acceso inmediato al corte de alimentación. El ESP8266 ya tiene el firmware y la credencial de la unidad 1. Q6 permanece bloqueada.

## Cancelación de DEMO_ORIGINAL

Con el despacho IoT inhibido, inmoviliza el chasis con las ruedas libres y usa los botones del mando original. Observa primero una ejecución completa y mide su duración. Repite la prueba pulsando CLAXON al inicio, a mitad y cerca del final de la secuencia. Registra si las ruedas se detienen, cuánto tardan y si la secuencia reaparece antes de completar su plazo natural. Comprueba también qué hace el vehículo si pierde la señal del mando. Mantén a mano el corte de alimentación del vehículo durante toda la prueba.

La comprobación anterior determina el comportamiento del mando y del vehículo original. Un bloqueo físico de Q6 solo puede levantarse después de demostrar la cancelación en la cadena IoT, incluida la pérdida de sesión o de enlace. La simulación del comando 64 queda disponible en las cuatro aplicaciones.

El operador observó aproximadamente 15 segundos de secuencia autónoma y pudo interrumpirla con CLAXON en las distintas fases que probó. Queda pendiente comprobar la pérdida de señal del mando y la pérdida del enlace del ESP8266.

El [parche de banco Q6](q6-bench.patch) añade una compilación `IOT43_Q6_BENCH` que registra en COM4 un único pulso Q6 nominal de 300 ms mediante el comando local `6`, previo turno vigente y salidas libres. Usa el temporizador de 10 ms existente. DETENER, la pérdida del enlace, el vencimiento del watchdog y un plazo de respaldo de 20 s solicitan un pulso local de CLAXON con una transición por cero. El backend conserva bloqueado Q6. El comando USB de banco carece de registro REST, RDS y ACK de 64.

Con el chasis inmovilizado y las ruedas libres, arma CONTROL y envía `6` una vez en el monitor serie. Comprueba que el botón DETENER de CONTROL interrumpe la secuencia. En otro intento, corta únicamente la conexión Wi-Fi del ESP8266 con la alimentación USB, el transmisor y el vehículo encendidos. Las ruedas deben parar y permanecer quietas al recuperar la conexión. Si cualquiera de las dos maniobras falla, corta la alimentación del montacargas y conserva el bloqueo remoto. Registra por separado el efecto de apagar el mando original mientras el vehículo sigue encendido.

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
