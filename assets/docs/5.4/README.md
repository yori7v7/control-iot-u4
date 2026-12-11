# Gemelo digital compartido HJ2025-1D

El gemelo Three.js se usa en CONTROL, MONITOREO y los visores de 5.1, 5.2 y 5.3. CONTROL sincroniza la pose estimada con el registro lógico o con los eventos y ACK de la unidad física. El usuario confirmó el funcionamiento simulado y físico con CONTROL `d3af3a1` y backend `aac24df`. Restablecer la vista recupera la cámara inicial.

DEMO_ORIGINAL provoca un único pulso físico Q6 de 300 ms. El gemelo estima tres ciclos de elevación y descenso de cinco segundos cada uno, con animación limitada al conjunto móvil del mástil. La parada mecánica al perder el enlace sigue sin confirmarse.

[Integración en CONTROL](integracion-control.md) · [Sincronización final](sincronizacion-real.md) · [Módulo compartido v1.0.0](https://yori7v7.github.io/control-iot-u4/gemelo-beta/compartido/v1.0.0/assets/js/twin/twin-embed.js)

## Referencia histórica del modelo A y B

Las mediciones y procedimientos siguientes documentan el prototipo local. Los registros de las primeras fases se conservan como evidencia histórica. Las dimensiones físicas y la calibración cinemática siguen pendientes.

Modelo procedural del mini montacargas amarillo de la unidad `RC-IOT-001`. La imagen local `C:\Users\alf13\Downloads\referencia-montacargas.webp` muestra tres cuartos delanteros, con cotas comerciales rotuladas. La geometría reproduce la silueta del contrapeso, la cabina abierta, el techo acanalado, los postes inclinados, el mástil oscuro con rejilla plateada, los rines y la diferencia de diámetro entre ruedas delanteras y traseras. El acabado del costado opuesto, techo, bajo y parte posterior se infirió a partir de esa vista. [Ficha comercial de referencia](https://www.mercadolibre.com.mx/montacargas-a-control-remoto-escala-164/p/MLM2066049881)

**Aprobación visual preliminar, 9 de diciembre de 2026.** El usuario validó la fidelidad visual de la réplica y el funcionamiento del visor de la Fase A. La Fase B usa la misma geometría. Las dimensiones y desviaciones frente al vehículo físico siguen pendientes de medición.

**Validación humana de la Fase B, 9 de diciembre de 2026.** El usuario aprobó el funcionamiento de todos los controles DEMO y de las funciones del visor. La aprobación corresponde a la operación local de la réplica.

## Visor y evidencia

Inicia el servidor desde la raíz del worktree en PowerShell.

```powershell
npm.cmd ci
npm.cmd start
```

Abre [Gemelo digital local](http://127.0.0.1:4173/control-iot-u4/gemelo-local.html). El visor carga paquetes desde el mismo origen local. Ofrece una vista orbital, frontal, trasera, izquierda, derecha, superior e inferior. Los botones + y − aplican zoom a la vista actual. **Restablecer** devuelve el encuadre isométrico y **Centrar réplica** devuelve el modelo a su pose inicial cuando está detenido. El lienzo orbital admite puntero, pantalla táctil y flechas del teclado. La cuadrícula del suelo tiene separaciones de 10 mm y está fija en la escena. Las cámaras siguen el centro de la réplica y conservan su orientación respecto a los ejes iniciales. El visor comunica fallos de carga y pérdida de contexto WebGL.

```powershell
npm.cmd test
npm.cmd run test:browser -- --retries=0 --output=test-results/twin-b-checks assets/tests/twin-preview.spec.js assets/tests/platform43.spec.js
```

Pasaron 57 pruebas de Node y 16 de Chrome. La prueba de navegador verifica el renderizado, la órbita por teclado, el zoom, la pantalla completa en navegadores compatibles, el restablecimiento, las seis vistas, el ancho de 390 px y los mandos DEMO. Durante la operación del DEMO observa cero Fetch/XHR, cero POST y cero conexiones WebSocket. [Renderizados de referencia de la Fase A](../../../test-results/twin-phase-a/) · [DEMO activa](../../../test-results/twin-phase-b/demo-activa.png) · [Giro en sitio](../../../test-results/twin-phase-b/giro.png) · [Vista móvil](../../../test-results/twin-phase-b/movil.png)

## Medidas del modelo

Los valores de geometría proceden de los vértices de Three.js en la pose neutra. Las dimensiones comerciales están redondeadas en la referencia. La etiqueta de escala comercial aproximada es 1:64. Las dimensiones de la escena son las del juguete nominal, expresadas en metros.

| Magnitud | Nominal de referencia | Modelo | Dimensión real | Desviación frente al vehículo |
| --- | ---: | ---: | --- | --- |
| Largo total, incluida la punta de las horquillas | 125 mm | 125.00 mm | Pendiente | Pendiente |
| Ancho total, por el eje delantero | 35 mm | 35.00 mm | Pendiente | Pendiente |
| Alto desde el suelo hasta el techo | 60 mm | 60.00 mm | Pendiente | Pendiente |
| Batalla, centro a centro | — | 55 mm | Pendiente | Pendiente |
| Diámetro delantero / trasero | — | 18.8 / 15.4 mm | Pendiente | Pendiente |
| Separación de centros de las dos horquillas | — | 15.4 mm | Pendiente | Pendiente |
| Altura de la cara inferior de las horquillas en reposo | — | ≈3.7 mm | Pendiente | Pendiente |

El coste medido del modelo es de 197 mallas, 27 852 triángulos y 2 151 616 bytes de atributos e índices geométricos únicos en CPU (≈2.05 MiB). Los cuatro módulos geométricos suman 15 843 bytes de código fuente, sin incluir Three.js, el renderizador o la interfaz. El modelo usa materiales PBR y genera el entorno de iluminación en memoria. Three.js se fija en `0.180.0` y el lockfile conserva el mismo paquete para Node y el navegador. La revisión soporta WebGL 2, OrbitControls y los complementos de geometría usados aquí. FPS en equipos físicos y latencia REST/WSS quedan pendientes.

## Arquitectura

```text
assets/
  js/twin/
    twin-model.js       Ensambla la réplica y publica nombre, versión y dimensiones.
    twin-geometry.js    Conversión de mm a m y primitivas con perfiles y biseles.
    twin-wheels.js      Ruedas, neumáticos, rines y pivotes de rodadura.
    twin-mast.js        Mástil, carro, rejilla y horquillas en reposo.
    twin-motion.js      Despacho local, cinemática y estado de órdenes.
    twin-demo.js        Enlace del motor con mandos, indicadores y efectos.
    twin-renderer.js    Escena, iluminación, encuadres, órbita y render bajo demanda.
    twin-preview.js     Controles y estados del visor local.
  css/twin-preview.css
  tests/
    twin-preview.html   Archivo local servido en /control-iot-u4/gemelo-local.html.
    twin-model.test.js
    twin-motion.test.js
    twin-preview.spec.js
```

La fábrica `createForkliftModel()` devuelve un `Group` de Three.js y se prueba en Node. Sus importaciones se resuelven por npm en Node y mediante un import map en el visor. El servidor local expone solamente los módulos de Three.js especificados para la inspección. El modelo puede montarse desde la misma fábrica en CONTROL, MONITOREO y las aplicaciones independientes cuando se autorice esa integración. El motor `createTwinMotion(model, { clock })` admite códigos mediante `dispatch(code, { durationMs })`, avanza con `advance(timestamp)` y expone el estado mediante `snapshot()`. `interrupt()` cancela trabajo pendiente y `resetPose()` centra el modelo en reposo. El motor opera sobre el grupo tridimensional con un reloj monótono. El adaptador local admite las entradas del visor; los adaptadores posteriores deberán validar el origen, la autorización y vigencia de cada intención antes de aplicarla. La secuencia estimada de código 64 es una acción del DEMO local.

```text
forklift-hj2025-1d
  chassis
    front-axle / rear-axle
      front-left-wheel / front-right-wheel / rear-left-wheel / rear-right-wheel
        <nombre-de-rueda>-roll
  bodywork
    rear-counterweight
  cab
    overhead-guard / seat / steering-console
  mast
    mast-fixed-rails / mast-inner-rails
    fork-carriage
      load-backrest / forks
        fork-left / fork-right (bajo forks)
```

| Elemento | Transformación y límites de esta fase |
| --- | --- |
| Chasis | Pose inicial identidad. Origen en el plano de suelo `Y=0`, en el centro transversal, entre los ejes. `+Z` apunta hacia las horquillas, `+Y` hacia arriba y `+X` a la izquierda del operador. Una rotación positiva alrededor de `+Y` lleva el frente hacia `+X`. |
| Ruedas delanteras | Centros `(±0.0135, 0.0094, 0.025)` m. Cada nodo `*-roll` comparte el centro de su rueda y usa el eje local `+X`. Un giro positivo transforma la parte superior hacia `+Z`. |
| Ruedas traseras | Centros `(±0.01365, 0.0077, -0.030)` m. Giro geométrico independiente con la misma convención. |
| Dirección | Eje direccional, pivotes, ángulos y tipo de transmisión pendientes de observación física. Las ruedas se muestran alineadas en la pose neutra. |
| Mástil, carro y horquillas | Grupos separados con transformaciones neutras fijas. Elevación, inclinación y topes pendientes de observación física. |
| Lentes y acabados | LUCES altera sólo la emisión de los materiales en la simulación. El estado físico de luces y de velocidad requiere evidencia del vehículo. |

La comprobación automática incluye límites volumétricos, apoyo dentro de 0.05 mm en la geometría, espacio abierto de la cabina, posición y separación de horquillas, ejes y giros independientes de rodadura, y muestreo radial de los pasos de rueda. La tolerancia geométrica corresponde a esta prueba digital.

## Bases de reutilización

| Repositorio y revisión vigente de `main` | Punto de entrada para integración posterior |
| --- | --- |
| CONTROL `bacf2f5` | `platform43/portal.js` y `platform43/client.js` gestionan sesión, reserva e inventario. `app.js` conecta `JoystickController`, `CommandService`, `DemoController`, `MonitoringController` y los clientes `services/ApiClient.js` y `services/WebSocketClient.js`. |
| FastAPI `4561b8a` | `app/platform43/{auth,admin,demos,guests,operations,sockets}.py`, modelos HTTP y eventos. [Contratos cotejados](contratos.md) |
| 5.1 `caab0fd` (cierre funcional `b55417a`) | `hand-tracker.js`, `calibration.js`, `directional-pose.js`, `gesture-engine.js` y `command-controller.js`. Mantener sectores del índice derecho, funciones de la mano izquierda, ambos puños para STOP y confirmación estable de 250 ms. [Mapa de gestos de 5.1](https://github.com/yori7v7/practica-5-1-cv-iot/blob/caab0fd36e6138c3e8b0c2ae34e2dd5253d9a8f8/README.md#gestos) |
| 5.2 `7ff1cc8` (mapeo validado en `331a6f0`) | `sensor-manager.js`, `rotation.js`, `orientation-engine.js` y `command-controller.js`. Mantener orientación directa en ocho sectores, calibración neutral, histéresis, auxiliares de la interfaz y giro horario para claxon. Los perfiles experimentales por sacudida quedan fuera de la integración prevista. [Mapeo y perfiles de 5.2](https://github.com/yori7v7/practica-5-2-sensores-iot/blob/7ff1cc80b3c0ed1cd8b84152d947908967b23f71/README.md) |
| 5.3 `9b05544` | `frontend/js/{audio-manager,ai-client,command-controller,remote-control}.js` y servicio `backend/{main,schemas,providers}.py`. Groq usa `whisper-large-v3-turbo` y `openai/gpt-oss-20b`. Conservar duración determinista en Python, confirmación humana única y STOP prioritario. [Contrato de voz extendida](https://github.com/yori7v7/practica-5-3-ia-iot/blob/9b05544c07d85b5a7811e058f2d8b6290ada6f3a/docs/voz-extendida.md) |

## Catálogo de referencia

| Código | Orden | Semántica documentada |
| ---: | --- | --- |
| 0 | DETENER | Parada |
| 1 | AVANZAR | Adelante |
| 2 | RETROCEDER | Atrás |
| 4 | IZQUIERDA | Dirección izquierda |
| 8 | DERECHA | Dirección derecha |
| 5 | AVANZAR_IZQUIERDA | Bits `1 \| 4` |
| 9 | AVANZAR_DERECHA | Bits `1 \| 8` |
| 6 | RETROCEDER_IZQUIERDA | Bits `2 \| 4` |
| 10 | RETROCEDER_DERECHA | Bits `2 \| 8` |
| 16 | LUCES | Alternancia |
| 32 | VELOCIDAD | Alternancia |
| 64 | DEMO_ORIGINAL | Secuencia autónoma del transmisor original, sujeta a las restricciones existentes |
| 128 | CLAXON | Pulso del claxon |

El DEMO del gemelo se ejecuta en memoria dentro del visor local. La DEMO programada existente ejecuta una secuencia gestionada por el servidor. El visor de la Fase B sólo ofrece simulación local.

## Cinemática de la Fase B

- AVANZAR y RETROCEDER se trasladan por el eje longitudinal del chasis. IZQUIERDA y DERECHA giran el rumbo en el sitio como una aproximación visual. Las diagonales describen arcos de radio estimado de 85 mm. Al retroceder a la izquierda, la trayectoria sale hacia la izquierda del operador y el frente gira a la derecha. La derecha es simétrica. La designación del eje físico de dirección y su recorrido quedan pendientes.
- El motor integra cada arco mediante su solución circular, mantiene la altura del chasis y normaliza ángulos. La rodadura se calcula con la proyección longitudinal del recorrido de cada rueda y su radio nominal. El giro de rumbo en el sitio usa rodadura estimada por lado. Mástil y horquillas mantienen sus transformaciones locales.
- VELOCIDAD alterna normal y rápida. Las magnitudes de laboratorio son 3.5 y 6.5 cm/s de traslación, con 0.95 y 1.30 rad/s para giro en sitio. El visor identifica la magnitud como estimada. LUCES alterna la emisión de los faros y pilotos. CLAXON muestra un aviso de 300 ms que se cancela con DETENER.
- Las direcciones aceptan 100–5000 ms y parten de 1000 ms. Cada orden direccional reemplaza a la anterior. El delta de integración se limita a 50 ms por cuadro y el plazo se evalúa con el reloj monótono. Si pasan más de 250 ms entre actualizaciones activas, o se oculta la página o se pierde WebGL, se interrumpe el movimiento. El radio de recorrido se limita a 25 cm desde el origen del modelo. DETENER elimina la orden activa y el pulso del claxon.
- DEMO_ORIGINAL ejecuta una secuencia estimada de 4 s con avance, arco hacia la izquierda, una pausa, giro a la derecha y retroceso. DETENER, Escape o una dirección manual cancela la secuencia. Pulsar DEMO de nuevo durante el recorrido conserva su plazo original.
- El visor mantiene una sola solicitud de fotograma pendiente. Durante la actividad repinta en cada cuadro y muestra los FPS medidos en ventanas de 500 ms. En reposo repinta bajo demanda y muestra un guion para FPS. El valor depende del navegador y del equipo.

### Comprobación humana de la Fase B

1. En **Mandos DEMO**, selecciona 1000 ms, prueba avance, retroceso y las cuatro diagonales y comprueba que la réplica queda quieta cuando el plazo llega a cero. Prueba ambas flechas laterales. Comprueba que las horquillas acompañan al chasis en su pose fija.
2. Enciende y apaga **Luces**, compara la velocidad normal y rápida y activa **Claxon**. Comprueba el último comando, la duración restante y los FPS durante una orden de al menos un segundo.
3. Inicia **DEMO original**, púlsala de nuevo y comprueba que la duración restante sigue bajando. Interrumpe la secuencia con **DETENER** o Escape. Iníciala de nuevo y deja que termine.
4. Durante una orden, pulsa **Restablecer** para volver al encuadre orbital. Después de detener, pulsa **Centrar réplica** para volver al origen y revisa las seis vistas. Si quieres medir la cadencia, anota el valor de FPS y el equipo, navegador y resolución usados.

## Revisión humana pendiente

Fotografiar el vehículo de frente, detrás, izquierda, derecha, arriba y abajo, con una regla en el mismo plano cuando sea posible. Medir largo con las horquillas en reposo, ancho, alto, batalla, diámetro de ruedas y altura/separación de horquillas. Comparar las seis vistas y registrar la diferencia observada y las correcciones de forma o color. Confirmar qué ruedas traccionan o direccionan, los signos físicos de giro y si el conjunto de carga se mueve.

Para las fases posteriores quedan el OpenAPI del despliegue, eventos de prueba con la unidad autorizada, límites de movimiento, mediciones de distancia/ángulo y tiempo, FPS en escritorio y teléfono, latencia lógica y física, y comprobación supervisada de parada local y watchdog. Las credenciales se introducen en la interfaz autorizada.
