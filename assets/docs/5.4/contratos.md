# Contratos de referencia de la actividad 5.4

Se cotejó el código de `main` remoto del backend en `4561b8aee97587b4eb77c17bb09692e6f1ca861f` y el OpenAPI de producción 4.3.0 durante D.2. El OpenAPI de plataforma declara 41 operaciones HTTP, incluidas las dos de salud. El código define además dos canales WSS. La voz se monta mediante un servicio auxiliar. La auditoría de 5.1/5.2/5.3 identifica el inventario académico de 21 como 20 operaciones HTTP de recursos y un WSS legado. [OpenAPI de producción](https://100-30-4-62.nip.io/openapi.json) · [Inventario de ambos modos](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/docs/4.3/apis.md) · [Recuento previo](https://github.com/yori7v7/practica-5-3-ia-iot/blob/9b05544c07d85b5a7811e058f2d8b6290ada6f3a/docs/contratos.md)

## Contrato vigente de control físico

La unidad RC-IOT-001, ID 1, usa el backend `aac24df` y el cliente CONTROL `d3af3a1`. El inventario de D.2 que sigue es histórico. [Operaciones vigentes](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/aac24df/app/platform43/operations.py) · [Canales vigentes](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/aac24df/app/platform43/sockets.py)

| Interfaz | Datos y efecto |
| --- | --- |
| GET `U/despacho` | Bearer. Para la unidad 1, informa `inhibido`, `sin_dispositivo` o `disponible_con_ack`, estado del dispositivo y disponibilidad de DEMO_ORIGINAL. |
| WSS de navegador | Ticket de un uso y subprotocolo `iot43`. La instantánea anuncia `turno_fisico_wss` al comprador autorizado. El cliente envía `turno_adquirir` o `turno_renovar` con `intento` y, al renovar, `permiso_control`. Recibe `turno_fisico` correlacionado con resultado, permiso, vigencia y tiempo de procesamiento. |
| POST y DELETE `U/armado` | Bearer. El POST con el mismo permiso renueva como respaldo. Devuelve el permiso, `vigencia_ms` y `procesamiento_ms`. DELETE solicita liberar el permiso y devuelve 204. |
| POST `U/movimientos` | Bearer. Usa el ID de catálogo, `permiso_control`, `duracion_ms` y `modalidad` para las órdenes físicas que los requieren. Los límites físicos son 5000 ms por dirección manual, gestual o sensorial y 10000 ms por voz extendida. |
| WSS de dispositivo | Canal separado `iot43-e1` con credencial de unidad, secuencia, firma y ACK. El backend publica `despachado` y `ack_dispositivo` con código, duración, hora e `id_movimiento` correlacionable con `movimiento`. |

`U` representa `/plataforma/vehiculos/{vehicle}`. El turno dura hasta 3500 ms y se revalida. CONTROL abre el respaldo HTTP a los 900 ms cuando WSS sigue pendiente y conserva la primera confirmación válida recibida dentro del plazo compartido. La pose es estimada. DEMO_ORIGINAL aplica un pulso Q6 de 300 ms y su animación estima tres ciclos en 15 s.

## Referencia histórica de D.2 y modo legado

## Estructuras JSON

Las llaves muestran todos los campos del objeto. Un signo `?` marca un campo opcional de entrada, y `|null` marca un valor anulable. Las fechas se serializan como cadenas. Entidades y parámetros de ruta usan IDs enteros positivos. `codigo` es el código lógico y `id_comando` identifica una fila.

| Estructura | Campos |
| --- | --- |
| Salud | `{status:"ok",service,environment}`, donde `environment` es `development` o `production` |
| Salud RDS | `{status:"ok",database:"available"}` |
| Alta de vehículo | `{nombre,modelo?:str|null,descripcion?:str|null,microcontrolador?:str|null}` |
| Edición de vehículo | Campos de alta más `activo:bool` requerido |
| Vehículo | `{id_vehiculo,nombre,modelo:str|null,descripcion:str|null,microcontrolador:str|null,fecha_registro:str|null,activo:bool}` |
| Alta de comando | `{nombre,codigo:int,descripcion?:str|null}` |
| Edición de comando | Campos de alta más `activo:bool` requerido |
| Comando | `{id_comando,id_vehiculo,nombre,codigo:int,descripcion:str|null,activo:bool}` |
| Estado | `{id_vehiculo,vehiculo,id_comando:int|null,comando:str|null,codigo:int|null,conectado:bool,fecha_actualizacion:str|null}` |
| Historial | `{id_historial,id_vehiculo,comando:str|null,codigo:int|null,fecha_hora:str|null,origen}`. El ID de historial es un entero de 64 bits. |
| Solicitud de movimiento | `{id_comando:int}` estricto y positivo. El cuerpo excluye la duración. |
| Movimiento | `{resultado:"ok",id_vehiculo,id_comando,comando,codigo:int,fecha_actualizacion:str|null,conectado:bool,origen:"API"}` |
| Alta de DEMO legada | `{nombre,descripcion?:str|null}` |
| Edición de DEMO legada | Campos de alta más `activo:bool` requerido |
| DEMO operativa | `{id_demo,id_vehiculo,nombre,descripcion:str|null,activo:bool}` |
| Alta de paso legado | `{id_comando,orden:int,duracion_ms:int,pausa_ms?:int}`. La pausa predeterminada es 0. |
| Edición de paso legado | Campos de alta, con `pausa_ms` requerida |
| Paso operativo | `{id_demo_movimiento,orden:int,id_comando,comando,codigo:int,duracion_ms:int,pausa_ms:int}` |
| Ejecución de DEMO | `{id_vehiculo,id_demo,estado:"iniciada"|"cancelada"}` |
| Perfil | `{id:int|null,rol:"administrador"|"usuario"|"invitado",nombre,vehiculo:int|null,vence}` |
| Sesión | Campos de Perfil más `token` opaco |

En error de negocio se recibe `{"detail":"…"}`. En validación 422, `detail` contiene una lista de objetos con `loc`, `msg` y `type`. Una respuesta 204 carece de cuerpo. [Modelos de FastAPI](https://github.com/yori7v7/vehiculo_iot_api_dev/tree/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/models) · [Identidad 4.3](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/platform43/security.py)

## Inventario académico y operaciones complementarias del modo legado

`V` es `/vehiculos/{id_vehiculo}`, `C` es `V/comandos/{id_comando}`, `D` es `V/demos/{id_demo}`, y `M` es `D/movimientos/{id_demo_movimiento}`. La clave de las escrituras legadas se declara como `LocalApiKey` en OpenAPI y viaja en `X-API-Key`. Una raya indica ausencia de cuerpo. La plataforma vigente usa las rutas del apartado siguiente. [Routers legados](https://github.com/yori7v7/vehiculo_iot_api_dev/tree/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/routers)

| N.º | Método y ruta | Credencial | Cuerpo → respuesta | Finalidad |
| ---: | --- | --- | --- | --- |
| 1 | GET `/vehiculos` | Pública | — → 200 lista de Vehículo | Listar unidades |
| 2 | POST `/vehiculos` | Clave | Alta de vehículo → 201 Vehículo | Crear una unidad |
| 3 | GET `V` | Pública | — → 200 Vehículo | Consultar una unidad |
| 4 | PUT `V` | Clave | Edición de vehículo → 200 Vehículo | Reemplazar sus datos |
| 5 | DELETE `V` | Clave | — → 204 | Eliminar una unidad |
| 6 | POST `V/comandos` | Clave | Alta de comando → 201 Comando | Crear una orden |
| 7 | GET `V/comandos` | Pública | — → 200 lista de Comando | Leer catálogo |
| 8 | PUT `C` | Clave | Edición de comando → 200 Comando | Actualizar una orden |
| 9 | DELETE `C` | Clave | — → 204 | Eliminar una orden |
| 10 | GET `V/estado` | Pública | — → 200 Estado o `null` | Leer estado registrado |
| 11 | GET `V/historial` | Pública | — → 200 lista de Historial | Leer hasta diez registros |
| 12 | POST `V/movimientos` | Clave | Solicitud de movimiento → 200 Movimiento | Registrar una orden individual |
| 13 | POST `V/demos` | Clave | Alta de DEMO legada → 201 DEMO operativa | Crear secuencia |
| 14 | GET `V/demos` | Pública | — → 200 lista de DEMO operativa | Listar secuencias |
| 15 | PUT `D` | Clave | Edición de DEMO legada → 200 DEMO operativa | Actualizar secuencia |
| 16 | DELETE `D` | Clave | — → 204 | Eliminar secuencia |
| 17 | POST `D/movimientos` | Clave | Alta de paso legado → 201 Paso operativo | Agregar un paso |
| 18 | GET `D/movimientos` | Pública | — → 200 lista de Paso operativo | Leer pasos en orden |
| 19 | PUT `M` | Clave | Edición de paso legado → 200 Paso operativo | Actualizar un paso |
| 20 | DELETE `M` | Clave | — → 204 | Eliminar un paso |
| 21 | WSS `/ws/vehiculos/{id_vehiculo}` | Pública | — → 101 y eventos JSON descritos abajo | Observar estado y publicaciones |
| Extra | POST `D/ejecutar` | Clave | — → 202 Ejecución de DEMO | Iniciar DEMO en servidor |
| Extra | POST `D/cancelar` | Clave | — → 200 Ejecución de DEMO | Cancelar DEMO activa |
| Extra | GET `/` | Pública | — → 200 Salud | Verificar proceso FastAPI |
| Extra | GET `/health/database` | Pública | — → 200 Salud RDS | Leer un procedimiento de salud en RDS |

## Plataforma 4.3 y voz

Base HTTPS `https://100-30-4-62.nip.io`. En las tablas de plataforma, `P` es `/plataforma`, `U` es `P/vehiculos/{vehicle}`, y `D43` es `U/demos/{demo}`. La unidad de esta actividad es `1`, serie `RC-IOT-001`. «Bearer» requiere sesión vigente y autorización del recurso. Las rutas de administración que indican «Admin» requieren el rol `administrador`. [Autenticación](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/platform43/auth.py) · [Operaciones de plataforma](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/platform43/operations.py)

| Método y ruta | Credencial | Cuerpo → respuesta | Finalidad |
| --- | --- | --- | --- |
| GET `/` | Pública | — → 200 Salud | Verificar FastAPI |
| GET `/health/database` | Pública | — → 200 Salud RDS | Verificar lectura en RDS |
| POST `P/sesion` | Pública | `{email,password}` → 200 Sesión | Iniciar sesión de 30 minutos |
| DELETE `P/sesion` | Bearer | — → 204 | Revocar la sesión |
| GET `P/perfil` | Bearer | — → 200 Perfil | Identificar sesión y alcance |
| PUT `P/perfil/password` | Bearer | `{actual,nueva}` → 204 | Cambiar contraseña y revocar sesiones |
| GET `P/vehiculos` | Bearer | — → 200 `[{id_vehiculo,nombre}]` | Listar unidades autorizadas |
| GET `U` | Bearer | — → 200 Vehículo | Consultar unidad autorizada |
| GET `U/comandos` | Bearer | — → 200 lista de Comando | Resolver catálogo efectivo |
| GET `U/despacho` | Bearer | — → 200 `{estado,demo_original:bool,demo_original_pendiente:bool,revision_comandos?:str}` | Consultar enlace lógico, restricción del 64 y revisión del catálogo del comprador |
| GET `U/estado` | Bearer | — → 200 Estado o `null` | Consultar estado lógico persistido |
| GET `U/historial` | Bearer | — → 200 lista de Historial | Leer hasta diez registros del alcance autorizado |
| POST `U/movimientos` | Bearer | Solicitud de movimiento → 200 Movimiento | Validar permiso efectivo, persistir y publicar |
| POST `U/ticket` | Bearer | — → 201 `{ticket}` | Emitir ticket de un uso, válido 20 s |
| GET `U/demos` | Bearer | — → 200 lista de DEMO operativa | Listar DEMOS disponibles |
| GET `D43/movimientos` | Bearer | — → 200 lista de Paso operativo | Leer los pasos en orden |
| POST `D43/ejecutar` | Bearer | — → 202 Ejecución de DEMO | Iniciar secuencia programada controlada por el servidor |
| POST `D43/cancelar` | Bearer | — → 200 Ejecución de DEMO | Solicitar cancelación lógica de la secuencia |
| GET `/voice/health` | Pública | — → 200 `{status:"ok",providers:{groq:{configurado,conectividad},gemini:{configurado,conectividad}}}` | Consultar disponibilidad y evidencia de conectividad ya observada |
| POST `/voice/interpret` | Bearer del comprador con unidad autorizada | Multipart `audio` binario, `proveedor` y `modo?` → 200 `{valido:bool,transcripcion:str,codigo:int|null,duracion_ms:int}` | Proponer una intención para confirmación humana |

El movimiento 4.3 usa exclusivamente el `id_comando` de la unidad. `estado` de despacho puede ser `inhibido`, `sin_dispositivo` o `disponible_sin_ack`. `revision_comandos` corresponde al comprador y enumera IDs separados por comas. Una orden fuera del catálogo efectivo se rechaza. La interpretación de voz admite `groq` y `gemini` en el contrato. Con `modo=academico` o sin modo, las direcciones duran 500–1000 ms, con 500 ms por defecto. En `extendido`, la duración direccional es 500–10000 ms, con 5000 ms por defecto. El límite del auxiliar es de 8 s de audio y 2 MiB. La duración propuesta pertenece al cliente de voz. [Despacho y tickets](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/platform43/sockets.py) · [Fuente del auxiliar](https://github.com/yori7v7/practica-5-3-ia-iot/blob/9b05544c07d85b5a7811e058f2d8b6290ada6f3a/backend/main.py) · [Duraciones de voz](https://github.com/yori7v7/practica-5-3-ia-iot/blob/9b05544c07d85b5a7811e058f2d8b6290ada6f3a/docs/voz-extendida.md)

### Administración y acceso público de la plataforma

Las entradas `Modelo`, `Unidad` y `DEMO editada` usan los contratos 4.3 que siguen. Los indicadores opcionales conservan las reglas de valor predeterminado del servidor. [Esquemas 4.3](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/platform43/models.py)

- Modelo `{sku,nombre,descripcion?:str|null,publico?:bool,activo?:bool,capacidades:[{codigo,nombre,invitado?:bool,habilitada?:bool}]}`. El conjunto de capacidades debe incluir DETENER habilitado.
- Unidad `{serie,modelo,nombre,estado?}`. El alta admite además `id_vehiculo_existente?:int|null`. Los estados de entrada admitidos son `inventario`, `exhibicion` y `baja`. La asignación usa su ruta propia con versión de titularidad.
- DEMO editada `{nombre,descripcion?:str|null,activo?:bool,pasos:[{codigo,duracion_ms,pausa_ms?}]}`. Los pasos tienen 30–12000 ms y pausas de hasta 12000 ms, con 60 s acumulados y hasta 24 pasos. El código 64 está excluido. El límite de claxon por paso es 300 ms.

| Método y ruta | Credencial | Cuerpo → respuesta | Finalidad |
| --- | --- | --- | --- |
| GET `P/catalogo` | Pública | — → 200 `{modelos:[{id,sku,nombre,descripcion}],unidades:[{vehiculo,nombre,modelo,disponible}]}` | Mostrar exhibición pública |
| POST `P/invitados/{vehicle}` | Pública | — → 201 Sesión | Reservar unidad de exhibición por 120 s |
| GET `P/reservas` | Admin | — → 200 `[{vehiculo,nombre,vence,revocada}]` | Listar reservas |
| DELETE `P/reservas/{vehicle}` | Admin | — → 204 | Revocar una reserva |
| GET `P/dashboard` | Admin | — → 200 `{modelos,unidades,vendidas,exhibicion,clientes,demos}` | Consultar totales |
| GET `P/usuarios?despues=0` | Admin | — → 200 `[{id,email,nombre,rol,activo}]` | Paginar usuarios |
| POST `P/usuarios` | Admin | `{email,nombre,password}` → 201 `{id}` | Registrar comprador |
| PUT `P/usuarios/{client}/acceso` | Admin | `{activo:bool}` → 204 | Cambiar acceso |
| GET `P/modelos?despues=0` | Admin | — → 200 lista de filas de modelo con `id,sku,nombre,descripcion,publico,activo,capacidades` | Paginar modelos y capacidades |
| POST `P/modelos` | Admin | Modelo → 201 `{id}` | Crear modelo |
| PUT `P/modelos/{model}` | Admin | Modelo → 200 `{id}` | Actualizar modelo y habilitaciones |
| GET `P/unidades?q=&estado=&despues=0` | Admin | — → 200 `[{vehiculo,serie,modelo,propietario,estado,version,nombre,nombre_modelo}]` | Buscar y paginar inventario |
| POST `P/unidades` | Admin | Unidad con campos de alta → 201 `{id_vehiculo}` | Alta o asociación de unidad |
| PUT `P/unidades/{vehicle}` | Admin | Unidad → 200 `{id_vehiculo}` | Cambiar datos de inventario |
| PUT `P/unidades/{vehicle}/asignacion` | Admin | `{propietario:int|null,version:int}` → 200 `{version}` | Asignar, transferir o revocar titularidad |
| GET `P/unidades/{vehicle}/titularidad` | Admin | — → 200 `[{id,propietario,anterior,actor,fecha}]` | Consultar transferencias |
| GET `P/auditoria?antes=0` | Admin | — → 200 `[{id,fecha,actor,vehiculo,accion,resultado}]` | Consultar auditoría |
| GET `P/modelos/{model}/demos` | Admin | — → 200 `[{id,nombre,descripcion,activo,pasos:[{codigo,duracion_ms,pausa_ms}]}]` | Listar DEMOS de fábrica |
| POST `P/modelos/{model}/demos` | Admin | DEMO editada → 201 `{id}` | Crear DEMO de fábrica |
| PUT `P/modelos/{model}/demos/{demo}` | Admin | DEMO editada → 200 `{id}` | Actualizar DEMO de fábrica |
| GET `U/demos/privadas` | Comprador titular | — → 200 `[{id,nombre,descripcion,activo,pasos:[{codigo,duracion_ms,pausa_ms}]}]` | Listar DEMOS privadas de su titularidad |
| POST `U/demos/privadas` | Comprador titular | DEMO editada → 201 `{id}` | Crear DEMO privada |
| PUT `U/demos/privadas/{demo}` | Comprador titular | DEMO editada → 200 `{id}` | Actualizar DEMO privada |

[Rutas de administración](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/platform43/admin.py) · [Rutas de invitación y reservas](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/platform43/guests.py) · [Rutas de DEMOS editables](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/platform43/demos.py)

## WSS de navegador

En `wss://100-30-4-62.nip.io/plataforma/ws/vehiculos/1` el cliente ofrece `["iot43", ticket]`. El servidor comprueba origen y autorización de la unidad, consume el ticket, y negocia `iot43`. Cada reconexión requiere un ticket nuevo. La conexión de navegador recibe eventos. El dispositivo tiene un WSS independiente en `/plataforma/ws/dispositivos/{vehicle}`, con credencial propia y un subconjunto de campos de despacho. La presencia del enlace figura como disponible sin ACK. [Canales del backend](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/platform43/sockets.py)

| Evento JSON | Campos y alcance |
| --- | --- |
| `estado_actual` | `{tipo_evento,id_vehiculo,comando:str|null,codigo:int|null,timestamp:str|null,estado:Estado|null}`. Instantánea al conectar. En 4.3 el backend devuelve `conectado:false` en el estado persistido. |
| `movimiento` | `{id_evento,tipo_evento,id_vehiculo,id_comando,comando,codigo,timestamp:str|null,conectado,origen:"API"}`. Publicación lógica tras persistir. Puede llegar antes de la respuesta HTTP. |
| `demo_inicio`, `demo_movimiento`, `demo_fin`, `demo_cancelada`, `demo_error` | `{id_evento,tipo_evento,id_vehiculo,id_demo,nombre_demo,comando,codigo,timestamp,id_demo_movimiento,id_comando,orden,duracion_ms,pausa_ms,conectado,mensaje}`. Desde `nombre_demo` los campos son anulables. |

HTTP exitoso acredita aceptación o persistencia según la operación. El WSS representa publicaciones lógicas de la unidad y el `id_evento` identifica una publicación. El modelo de movimiento carece de secuencia monotónica, duración individual y telemetría de pose. La respuesta HTTP carece de `id_evento`. La correlación por unidad, ID, código, nombre, timestamp no nulo, conexión y origen puede encontrar un evento compatible o ambiguo. Cualquier animación futura basada en estos eventos describirá pose estimada. [Eventos de estado y movimiento](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/websocket/events.py) · [Eventos de DEMO](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/websocket/demo_events.py)
