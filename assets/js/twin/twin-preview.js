const stage = document.querySelector('#stage');
const host = document.querySelector('#canvas-host');
const status = document.querySelector('#viewer-status');
const viewTitle = document.querySelector('#view-title');
const interaction = document.querySelector('#interaction');
const views = [...document.querySelectorAll('[data-view]')];
const reset = document.querySelector('#reset');
const zoomIn = document.querySelector('#zoom-in');
const zoomOut = document.querySelector('#zoom-out');
const fullscreen = document.querySelector('#fullscreen');

function showStatus(message) {
  status.hidden = !message;
  status.textContent = message;
}

async function start() {
  try {
    const [{ createForkliftModel }, { createTwinRenderer }, { mountTwinDemo }] = await Promise.all([
      import('./twin-model.js'),
      import('./twin-renderer.js'),
      import('./twin-demo.js'),
    ]);
    const model = createForkliftModel();
    let viewer;
    const demo = mountTwinDemo(document, model, () => viewer?.invalidate());
    viewer = createTwinRenderer(host, model, {
      onFrame: demo.onFrame,
      descriptionId: 'interaction',
      onContextChange(available) {
        demo.setAvailable(available);
        showStatus(available ? '' : 'Se interrumpió el contexto gráfico. Esperando a WebGL.');
      },
    });
    demo.setAvailable(true);

    function select(button) {
      viewer.setView(button.dataset.view);
      stage.dataset.view = button.dataset.view;
      views.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
      viewTitle.textContent = button.textContent;
      interaction.textContent = button.dataset.view === 'orbit'
        ? 'Arrastra o usa las flechas para orbitar. Rueda o pellizca para acercar.'
        : 'Vista ortográfica fija. Usa + y − para cambiar el zoom.';
    }

    for (const button of views) {
      button.disabled = false;
      button.addEventListener('click', () => select(button));
    }
    reset.disabled = zoomIn.disabled = zoomOut.disabled = false;
    reset.addEventListener('click', () => select(views[0]));
    zoomIn.addEventListener('click', () => viewer.zoom(1.2));
    zoomOut.addEventListener('click', () => viewer.zoom(1 / 1.2));

    if (document.fullscreenEnabled && stage.requestFullscreen) {
      fullscreen.hidden = false;
      fullscreen.addEventListener('click', async () => {
        try {
          if (document.fullscreenElement) await document.exitFullscreen();
          else await stage.requestFullscreen();
          showStatus('');
        } catch {
          showStatus('El navegador no pudo abrir la pantalla completa.');
        }
      });
      document.addEventListener('fullscreenchange', () => {
        const label = document.fullscreenElement ? 'Salir de pantalla completa' : 'Pantalla completa';
        fullscreen.setAttribute('aria-label', label);
        fullscreen.title = label;
      });
    }
    select(views[0]);
    showStatus('');
  } catch (error) {
    console.error('Visor local HJ2025-1D:', error);
    showStatus('No se pudo cargar el modelo. Verifica que el servidor local esté activo y que el navegador sea compatible con WebGL 2.');
  }
}

void start();
