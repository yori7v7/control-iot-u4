# Sincronización de CONTROL y MONITOREO

## Operación final

- CONTROL abre por defecto en **Simulación**. El comprador puede seleccionar **Registro lógico** cuando el despacho está inhibido o **Control físico** para RC-IOT-001, unidad 1, cuando el despacho y el ACK firmado están disponibles.
- El turno físico exclusivo se adquiere y renueva por WSS. Cuando la renovación llega a 900 ms pendiente, se inicia el respaldo HTTP con el mismo permiso. La primera confirmación válida dentro del plazo compartido gana. El servidor mantiene los 3500 ms y el rearme es manual.
- El navegador distingue registro RDS, despacho y ACK firmado. El gemelo aplica la duración autorizada de los eventos correlacionados, descarta duplicados y órdenes vencidas y mantiene la pose como estimación. MONITOREO observa la misma unidad sin tomar el turno.
- DEMO_ORIGINAL aplica un pulso Q6 de 300 ms y se representa con tres ciclos estimados en 15 s. La parada mecánica ante pérdida de enlace sigue sin confirmarse.

La validación final del usuario confirmó simulación y actuación física en CONTROL `d3af3a1` y backend `aac24df`. [Contrato](contratos.md) · [Publicación final](https://github.com/yori7v7/control-iot-u4/actions/runs/48738119236)

## Antecedente D.2 · Registro lógico con despacho inhibido

El checkpoint D.1 es `6953f5e`. La beta abre en **DEMO local**. Las cuatro modalidades, incluso la voz con Groq, conservan su árbitro, el mismo modelo y su propio procesamiento de entradas. En DEMO, interpretar voz puede usar el auxiliar HTTPS. Los comandos y recorridos DEMO se ejecutan en la réplica sin POST de movimientos.

## REAL y MONITOREO

1. Inicia sesión desde **Acceso**. Abre la exhibición lógica para una prueba breve o selecciona una unidad asignada desde **Cuenta**.
2. Selecciona **REAL · registro lógico**. La beta autentica REST, pide un ticket nuevo, negocia `iot43` y concilia la instantánea WSS con estado, catálogo y permisos del servidor.
3. Pulsa **Armar registro lógico** en CONTROL cuando aparezca el despacho inhibido. El cliente verifica de nuevo `GET /despacho` antes de cada escritura, incluidos STOP y el inicio de una DEMO programada. `sin_dispositivo` y `disponible_sin_ack` permiten observar y bloquean las escrituras de la beta.
4. Mantén una dirección, suéltala y observa su registro y STOP. Cambia a **MONITOREO**. El mismo canvas muestra la pose estimada, las publicaciones WSS y el historial RDS autorizado. El backend oculta el historial persistido a invitados y limita su catálogo y turno.
5. Desconecta y reconecta la red. La réplica se detiene, REAL queda desarmado y el cliente solicita una instantánea nueva sin reanudar la orden anterior.

`twin-arbiter.js` admite órdenes de una sola modalidad. En REAL las envía a `twin-sync.js`, que reutiliza `ApiClient` y `WebSocketClient`. Las escrituras se serializan y STOP borra la cola y congela la réplica de inmediato. Con REST autorizado e inhibido, solicita DETENER después de resolver una escritura en vuelo. Una pérdida de sesión o un fallo de red pueden impedir ese registro y se indican como falta de confirmación. No hay reintentos automáticos de órdenes.

| Evidencia | Interpretación |
| --- | --- |
| Intención del árbitro | Orden solicitada, pendiente de autorización y del catálogo efectivo |
| HTTP 200 de movimiento | El backend aceptó y persistió el comando en la unidad |
| WSS `movimiento` válido | Publicación lógica de una orden registrada. Puede correlacionarse por los campos comunes con HTTP |
| `GET /historial` | Entrada de auditoría operativa visible según rol y titularidad |
| `disponible_sin_ack` | El servidor detecta enlace de dispositivo. El contrato de navegador no ofrece reporte de ejecución |
| Pose estimada | Resultado local de cinemática. La instantánea inicial aporta contexto y nunca inicia una animación |

Los POST de movimiento individual llevan exclusivamente `id_comando`. En el gemelo, una entrada direccional sostenida conserva 5000 ms y la voz conserva la duración validada, hasta 10000 ms en modo extendido. El plazo corre desde la intención local. Un evento externo sin duración usa una estimación de 1000 ms. Los pasos de DEMO programada tienen duración y secuencia propias en WSS. `DEMO_ORIGINAL` (64) se mantiene como simulación local y el catálogo REAL lo excluye durante D.2. El servicio de voz informa si Groq respondió anteriormente. La salud no consume cuota de interpretación.

La prueba textual limitada permanece en DEMO. En REAL la voz usa el procesamiento remoto de audio, la propuesta validada y la confirmación existentes.

El filtro conserva IDs recientes, compara timestamps por unidad y acepta sólo tipos documentados. El SQL del laboratorio devuelve horas de la máquina sin zona. El cliente de loopback las interpreta en la zona local. El despliegue HTTPS interpreta fechas sin zona como UTC. La correlación compara las cadenas originales, incluidos sus decimales.

## Laboratorio y alcance físico

La integración local usa FastAPI en `127.0.0.1:8043` mediante `scripts.local43` y MySQL aislado en `127.0.0.1:33343`. El arranque exige `APP_ENV=development`, `PLATFORM43_ENABLED=true` y `PLATFORM43_DISPATCH=false`, y valida el directorio de datos. Con ese laboratorio disponible, usa PowerShell desde CONTROL.

```powershell
npm.cmd test
$env:IOT43_LIVE = '1'
npm.cmd run test:browser -- --workers=1 --retries=0 assets/tests/platform43-live.spec.js assets/tests/twin-real.spec.js assets/tests/twin-console.spec.js assets/tests/twin-sensors.spec.js
Remove-Item Env:IOT43_LIVE
```

Producción calcula el estado del despacho al arrancar FastAPI 4.3. En su instalación actual, el permiso lo controla `C:\ProgramData\VehiculoIoT\Cutover43\dispatch.enabled`. Para D.2, conserva el servidor **inhibido** y el equipo físico apagado durante las comprobaciones. La exhibición pública ID 4 carece de equipo asignado. La reactivación del permiso corresponde a la Fase E con el procedimiento de despliegue, la prueba de banco y un operador presente. [Beta HTTPS](https://yori7v7.github.io/control-iot-u4/gemelo-beta/)

## Evidencia del 10 de diciembre de 2026

| Entorno | Instantánea desde inicio del socket | AVANZAR, POST → HTTP / WSS | DETENER, POST → HTTP / WSS |
| --- | ---: | ---: | ---: |
| Laboratorio aislado | 52 ms | 53 / 50 ms | 53 / 51 ms |
| EC2, exhibición lógica ID 4, despacho inhibido | 508 ms | 417 / 411 ms | 318 / 314 ms |

Son muestras individuales de un cliente independiente. La medición de POST excluye la consulta previa de despacho. En producción se observó HTTP 401 sin sesión, HTTP 404 al consultar otra unidad y rechazo al reutilizar el ticket. AVANZAR resolvió el ID 19 y DETENER resolvió el ID 18, con publicaciones WSS correlacionadas y cierre de sesión HTTP 204. No se escribieron órdenes en la unidad física ID 1. El historial de comprador, la cesión y el cierre del WSS del titular anterior se comprobaron con una unidad sintética y MySQL de laboratorio.
