# CONTROL IoT · Actividad 5.4

Portal de control, monitoreo y administración del **Mini RC Forklift HJ2025-1D**, unidad **1**, serie **RC-IOT-001**. Integra joystick, visión por computadora (5.1), sensores del teléfono (5.2), IA por voz (5.3) y el gemelo digital Three.js compartido (5.4).

[CONTROL oficial](https://yori7v7.github.io/control-iot-u4/) · [CONTROL Beta](https://yori7v7.github.io/control-iot-u4/gemelo-beta/) · [API y firmware](https://github.com/yori7v7/vehiculo_iot_api_dev) · [Swagger](https://100-30-4-62.nip.io/docs)

## Usar el producto

1. Abre **CONTROL**. La **Simulación** predeterminada permite usar los mandos y el gemelo en el navegador. Los modos remotos requieren los servicios de AWS disponibles. AWS quedó apagado al cierre documental.
2. Para usar la unidad física, inicia sesión como comprador en **Acceso**, elige **Cuenta → Mis vehículos → RC-IOT-001** y selecciona **Control físico** en **CONTROL**. Con operador presente, despacho general disponible y **Conectado · ACK firmado**, pulsa **Habilitar control físico**. **DETENER** queda disponible para interrumpir la orden.
3. Abre **MONITOREO** en otra ventana, selecciona la misma unidad y conserva **Solo observación**. El gemelo sincroniza los eventos de esa unidad sin adquirir su turno. **Restablecer vista** recupera la perspectiva inicial de la cámara.
4. Usa **Registro lógico** para el registro autorizado con despacho inhibido. Las **DEMOS programadas** son recorridos guardados de fábrica o del comprador que se ejecutan y cancelan mediante el servidor.

| Modalidad | Uso en CONTROL universal | Aplicación independiente |
| --- | --- | --- |
| Manual | Joystick con teclado, ratón o toque. Soltar o regresar al centro solicita DETENER. | Integrada en CONTROL |
| Gestos 5.1 | Activa la cámara y calibra. Mano derecha para direcciones, izquierda para auxiliares y ambos puños para DETENER. | [IoT Vision Control](https://yori7v7.github.io/practica-5-1-cv-iot/) |
| Sensores 5.2 | Activa y calibra con el teléfono en neutral. Mantén la habilitación táctil para mover. Giro antihorario para luces y horario para claxon. Hay botones táctiles para los cuatro auxiliares. | [IoT Sensor Control](https://yori7v7.github.io/practica-5-2-sensores-iot/) |
| Voz 5.3 | Graba, revisa la transcripción y confirma la propuesta una vez. Groq procesa el audio con Whisper Large V3 Turbo y GPT-OSS 20B. | [IoT Voice Control](https://yori7v7.github.io/practica-5-3-ia-iot/) |

Las tres aplicaciones independientes comparten el visor 5.4. Sus propias consolas ofrecen simulación y registro lógico sujeto al estado permitido del servidor. La operación física de las cuatro modalidades se concentra en CONTROL universal. [Guía de modalidades](assets/docs/5.4/integracion-control.md)

**Administración** conserva inventario, clientes, modelos, capacidades, titularidad, reservas, auditoría y recorridos de fábrica. El comprador accede a sus unidades y recorridos privados. El invitado recibe una reserva de hasta 120 segundos para la unidad lógica de exhibición **4**, con DETENER y AVANZAR sujetos a su catálogo. [Guía de roles 4.3](assets/docs/4.3/README.md)

## Catálogo físico

| Código | Comando | Código | Comando |
| ---: | --- | ---: | --- |
| 0 | DETENER | 8 | DERECHA |
| 1 | AVANZAR | 9 | AVANZAR_DERECHA |
| 2 | RETROCEDER | 10 | RETROCEDER_DERECHA |
| 4 | IZQUIERDA | 16 | LUCES |
| 5 | AVANZAR_IZQUIERDA | 32 | VELOCIDAD |
| 6 | RETROCEDER_IZQUIERDA | 64 | DEMO_ORIGINAL |
| 128 | CLAXON | | |

Los movimientos direccionales tienen un máximo de 5000 ms para joystick, gestos y sensores. La voz académica propone entre 500 y 1000 ms, y la voz extendida entre 500 y 10000 ms. El servidor autoriza la duración y resuelve los IDs del catálogo por unidad.

**DEMO_ORIGINAL** es un auxiliar ordinario bajo los mismos permisos y turno físico. Aplica un único pulso Q6 de **300 ms**. El operador observó una secuencia mecánica autónoma de unos **15 segundos**. El gemelo representa **tres ciclos estimados de elevación y descenso en 15 segundos**. DETENER solicita cancelar mediante CLAXON. La parada mecánica ante pérdida del enlace sigue sin confirmarse. Las DEMOS programadas tienen su propia secuencia y cancelación.

## Arquitectura y turno físico

GitHub Pages sirve CONTROL y el módulo compartido de Three.js. El navegador usa HTTPS REST y WSS con ticket de un solo uso. Caddy termina TLS en AWS EC2 Windows y deriva a FastAPI, que autoriza por sesión, rol, unidad y catálogo y persiste en Amazon RDS MySQL. El ESP8266 NodeMCU se conecta por un WSS separado, recibe tramas firmadas y acciona el 74HC595 y los optoacopladores PC817. El auxiliar FastAPI de voz llama a Groq. [Contratos vigentes](assets/docs/5.4/contratos.md) · [Sincronización](assets/docs/5.4/sincronizacion-real.md)

El turno exclusivo de 3500 ms se adquiere y renueva por el WSS autenticado de CONTROL. Cuando una renovación tarda 900 ms, el cliente abre el respaldo HTTP concurrente con el mismo permiso. Ambos comparten el presupuesto disponible. La primera confirmación válida y correlacionada dentro del plazo cancela el transporte pendiente. DETENER, watchdog, vigencia, exclusividad, autorización y revocación conservan su función. El restablecimiento del enlace requiere armado manual.

La vista distingue registro en RDS, despacho y ACK firmado. El ACK acredita la respuesta del ESP8266. La **pose del gemelo es estimada** y el estado físico de luces, velocidad y elevación requiere medición u observación. [Gemelo compartido, geometría y límites](assets/docs/5.4/README.md)

## Evidencia y entrega

- El usuario confirmó el funcionamiento **simulado y físico** del producto con CONTROL [`d3af3a1`](https://github.com/yori7v7/control-iot-u4/commit/d3af3a1) y backend [`aac24df`](https://github.com/yori7v7/vehiculo_iot_api_dev/commit/aac24df). La validación incluye las cuatro modalidades, DEMO_ORIGINAL y la observación del gemelo.
- CONTROL registró 105 pruebas JavaScript y 18 de navegador aprobadas. Los perfiles de producción con respuestas WSS a 1004 y 1003 ms se reprodujeron en las regresiones. El backend registró 21 pruebas focalizadas aprobadas y el diagnóstico en EC2 confirmó el mismo permiso para WSS y REST. [Publicación funcional verificada](https://github.com/yori7v7/control-iot-u4/actions/runs/48738119236)
- Usa [CONTROL local](http://127.0.0.1:4173/control-iot-u4/) con `npm.cmd ci` y `npm.cmd start` desde la raíz para consultar la simulación. [Visor local A/B](http://127.0.0.1:4173/control-iot-u4/gemelo-local.html) · [Antecedentes 4.1–4.3](assets/docs/4.3/README.md)
- Quedan por medir dimensiones físicas, velocidad, giro, posición de las horquillas y latencia mecánica. Sensores de posición, ángulo y elevación permitirían calibrar el gemelo y cuantificar su error.

**Contexto académico.** Actividad 5.4 de Implementación de Soluciones IoT, Ingeniería en Sistemas Computacionales. Diego Yorel Castelán Silva (22200717), Tecnológico Nacional de México, Instituto Tecnológico de Pachuca. Docente Víctor Manuel Pinedo Fernández. Diciembre de 2026.
