# Modalidades de CONTROL y gemelo digital

Los puntos de entrada son [CONTROL oficial](https://yori7v7.github.io/control-iot-u4/), [beta](https://yori7v7.github.io/control-iot-u4/gemelo-beta/) y [CONTROL local](http://127.0.0.1:4173/control-iot-u4/). Para el servidor local están documentados `npm.cmd ci` y `npm.cmd start` desde la raíz. CONTROL reúne joystick, gestos, giroscopio y voz en los tres modos operativos. El usuario confirmó la versión final simulada y física. Las medidas físicas y la calibración cinemática siguen pendientes. [Uso y catálogo](../../../README.md#usar-el-producto)

## Uso

| Modalidad | Prueba local |
| --- | --- |
| Joystick y teclado | Arrastra el joystick con ratón o toque. Las flechas funcionan con el joystick enfocado. Al soltar se detiene. Las teclas de dirección en pantalla ejecutan una orden de un segundo y los auxiliares usan el catálogo de 13 códigos. |
| Gestos | Activa la cámara, pulsa **Calibrar manos** y sigue los cuatro pasos. Con la mano izquierda cerrada, apunta con el índice derecho para dirigir. Mantén la postura 250 ms. Ambos puños detienen. El lienzo muestra hasta 42 landmarks, las conexiones, el vector del índice y las referencias calibradas. **Ver como espejo** cambia la presentación. **Origen ya espejado** se aplica cuando el controlador de cámara invierte el flujo original y requiere una nueva calibración. |
| Giroscopio | Pulsa **Fijar vertical** o desactiva la rotación automática del teléfono. Activa los sensores y calibra con el teléfono erguido, quieto y en neutral. Mantén pulsada la habilitación para inclinarlo o girarlo como volante. El giro antihorario activa luces y el horario activa claxon. Luces, Velocidad, DEMO original y Claxon también funcionan mediante un toque independiente en DEMO. Al soltar o perder lecturas recientes se desarma la dirección. |
| Voz | Elige **Académico** o **Extendido**, pulsa **Grabar audio** y luego **Interpretar audio**. Comprueba la transcripción, la orden y su duración. Confirma una vez dentro de la cuenta regresiva. STOP reconocido tiene prioridad. **Probar texto sin IA** se identifica como una prueba limitada de la gramática reutilizada. |

Cambiar de modalidad o pasar a MONITOREO detiene la simulación e invalida la entrada anterior. La consola libera la cámara, el micrófono y los listeners de la modalidad abandonada. MONITOREO presenta la pose estimada y hasta diez órdenes de la sesión local. **Restablecer vista** modifica la cámara. **Centrar réplica** recoloca la escena en reposo. **DETENER** está disponible en el encabezado y al entrar en pantalla completa.

Joystick, gestos y giroscopio admiten hasta 5000 ms por dirección sostenida. El vencimiento detiene el gemelo. Para repetir el mismo sentido, vuelve a neutral. Un cambio válido de dirección sustituye el movimiento anterior y abre su propio plazo. Al perder el seguimiento de manos o recibir una lectura ambigua, se detiene la orden vigente y se conserva el bloqueo de la dirección anterior. Los botones direccionales de un solo toque conservan 1000 ms.

Claxon conserva su aviso visual y reproduce un tono local mediante Web Audio después de la primera interacción del usuario. El pulso dura 300 ms en joystick y gestos, y 500 ms en giroscopio. Activar de nuevo durante el pulso no lo prolonga. DETENER cancela el aviso y el sonido.

Para las pruebas humanas en Android, abre la beta HTTPS en Chrome y permite los sensores. Prueba cada giro sostenido y vuelve a neutral antes del siguiente movimiento. La transición detiene la dirección y conserva la habilitación. Un cambio real de pantalla suspende el control. Al regresar a la misma vertical, vuelve a neutral y pulsa la habilitación de nuevo. Si cambia el marco de calibración, CONTROL solicita recalibrar. Comprueba que soltar o cambiar de pestaña detenga la dirección.

## Uso físico y voz

El comprador selecciona RC-IOT-001, confirma el ACK firmado y arma manualmente el control físico en operación supervisada. MONITOREO abre la misma unidad en solo observación. En CONTROL, los trece códigos dependen del catálogo efectivo y del turno vigente. El código 64 es un auxiliar ordinario, con pulso único de 300 ms y animación estimada de 15 s. Las DEMOS programadas conservan su propia ejecución. [Contrato de sincronización](sincronizacion-real.md)

La voz del comprador usa `/voice/interpret` mediante el auxiliar FastAPI, Whisper Large V3 Turbo y GPT-OSS 20B en Groq. La propuesta requiere una confirmación. El modo extendido admite hasta 10000 ms. La disponibilidad de la IA en línea depende de los servicios desplegados.

## Antecedentes de integración C y D.1

Los estados y los pasos de publicación que siguen corresponden al ciclo previo con actuación inhibida. El checkpoint `3abde08` registra la aprobación de las fases A y B.

La entrada predeterminada es DEMO. El motor trabaja en memoria y usa el mismo renderizador en CONTROL y MONITOREO. La reproducción local admite hasta 10000 ms en una dirección desde voz. La velocidad y la rodadura siguen siendo estimaciones. La orden 64 activa la secuencia estimada **DEMO original**. **Ejecutar DEMO programada** aplica el **Recorrido de práctica** con pasos y pausas independientes.

**Acceso** conserva sesiones, inventario y administración. **Cuenta → Mis DEMOS** conserva la edición autorizada. **Consultar registros de la unidad** abre el estado e historial de plataforma con los clientes existentes y la actuación REAL desarmada. Esta consulta usa su sesión autorizada. El gemelo de la Fase C recibe solamente las intenciones del DEMO local. Los eventos WSS de esta consulta quedan en el monitoreo de plataforma.

La voz reutiliza MediaRecorder, el analizador de amplitud, la confirmación y el contrato de 5.3. El servicio existente transcribe con Whisper large-v3-turbo y utiliza GPT-OSS 20B mediante Groq para la clasificación cuando su analizador verifica la intención. El servidor devuelve únicamente la propuesta y su transcripción. En Pages, `/voice/interpret` requiere una sesión de comprador autorizada para la unidad ID 1. La beta informa si el auxiliar HTTPS no responde. Los mandos DEMO y la prueba textual siguen disponibles.

En D.1, CONTROL muestra la transcripción y respeta el resultado de `/voice/interpret`, incluidos los rechazos. La corrección de posición del complemento temporal vive en el validador Python de 5.3 y requiere actualizar el auxiliar instalado en EC2. El mismo validador limita la duración en los dos modos y comprueba el catálogo efectivo. La ejecución en CONTROL sigue siendo DEMO local después de confirmar. El estado «Groq configurado» indica configuración del servidor. El servicio distingue ese estado de una respuesta ya observada de Groq. [Paquete y procedimiento D.1](../../../deploy/voice-d1/README.md)

### Laboratorio de voz

En PowerShell, inicia el laboratorio existente de 5.3 en otra terminal y conserva CONTROL en el puerto 4173.

```powershell
Set-Location 'C:\Users\alf13\Documents\practica-5-3-ia-iot'
& .\backend\.venv\Scripts\python.exe -B -m uvicorn backend.groq_lab:create_lab --factory --host 127.0.0.1 --port 8002 --no-proxy-headers --no-access-log
```

El servidor de desarrollo reenvía las dos rutas existentes del laboratorio desde el mismo origen a `127.0.0.1:8002`. El reenvío de audio exige una solicitud multipart del mismo origen y limita el tamaño. El artefacto estático excluye el servidor de desarrollo. Para la ronda humana, comprueba el estado primero y realiza una grabación corta con la clave de Groq configurada del lado del laboratorio.

## Componentes y procedencia

| Componente | Responsabilidad |
| --- | --- |
| `assets/js/twin/twin-model.js` y módulos geométricos | Fábrica de la réplica aprobada en A y B. |
| `assets/js/twin/twin-motion.js` | Recibe códigos y duraciones. Aplica traslación, giro, rodadura y efectos lógicos bajo plazos del reloj monótono. |
| `assets/js/twin/twin-arbiter.js` | Una fuente activa y un ámbito de cancelación. Invalida envíos por generación, aplica STOP y coordina la DEMO programada. |
| `assets/js/twin/twin-console.js`, `twin-renderer.js`, `index.html` y `twin-console.css` | Integran el panel en la consola y trasladan el mismo visor entre CONTROL y MONITOREO. |
| `assets/js/modalities/` | Adaptadores de gestos, giroscopio y voz. Las fuentes se aislaron para reutilizar sus motores y controladores vigentes. |

Las fuentes corresponden a los `main` cotejados de 5.1 `caab0fd`, 5.2 `7ff1cc8` y 5.3 `9b05544`. Se conserva el modelo de manos de 5.1, con su licencia, y se fija MediaPipe Tasks Vision en `0.10.21`. El motor 3D y el árbitro usan códigos lógicos e interfaces locales, sin depender del DOM de los repositorios auxiliares.

`HandIdentity` proporciona la misma lateralidad anatómica al lienzo, a la calibración y a los comandos. Si el flujo de cámara ya viene espejado, corrige la etiqueta una vez. El espejo de presentación sólo cambia la proyección. Los cuatro pasos exigen derecha, izquierda, derecha y derecha, respectivamente. La calibración guarda las escalas de palma y las referencias del índice. La continuidad de muñeca puede vetar un intercambio abrupto de etiquetas, y las detecciones dudosas paran el DEMO hasta recuperar las manos. [Salida de Hand Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker?tab=Web#outputs)

## Comprobaciones

```powershell
npm.cmd test
npm.cmd run test:browser -- --retries=0 assets/tests/twin-console.spec.js assets/tests/platform43.spec.js assets/tests/twin-preview.spec.js
```

Las pruebas enfocadas usan MediaRecorder con micrófono ficticio, un doble multipart del servicio de voz, orientación sintética y MediaPipe con detecciones controladas. También verifican la cancelación de respuestas tardías, el espejo, recalibración, pérdida de manos y la conservación de las rutas de plataforma. La consulta de FastAPI y MySQL en vivo queda fuera de estas pruebas.

## Publicación de la beta

`.github/workflows/pages-gemelo-beta.yml` empaqueta la revisión estable `bacf2f505e073ca970e1cc9531d9fc6ff265dfb6` en la raíz y CONTROL actualizado bajo `gemelo-beta/`. Antes de subir el artefacto, el workflow compara byte a byte todos los archivos públicos de la raíz con el sitio ya publicado. La beta empaqueta Three.js, MediaPipe, WASM y el modelo de manos bajo la subruta. Las dependencias de desarrollo, las pruebas, la configuración del laboratorio y los archivos de credenciales quedan fuera del artefacto.
