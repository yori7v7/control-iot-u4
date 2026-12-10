// Adapted from 5.2. The lock and any fullscreen session belong to this modality.
export function bindPortraitLock(button, { platform, signal, onExit, report }) {
  const document = button.ownerDocument;
  const root = document.documentElement;
  const orientation = platform.screen?.orientation;
  const fallback = 'Desactiva la rotación automática del teléfono y úsalo en vertical.';
  let locked = false;
  let lockRequested = false;
  let ownsFullscreen = false;
  let busy = false;

  async function closeFullscreen() {
    const close = ownsFullscreen && document.fullscreenElement === root;
    ownsFullscreen = false;
    if (close) await document.exitFullscreen();
  }

  function reset() {
    if (lockRequested) orientation.unlock();
    lockRequested = false;
    locked = false;
    button.textContent = 'Fijar vertical';
  }

  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement || (!ownsFullscreen && !lockRequested)) return;
    ownsFullscreen = false;
    reset();
    onExit('Saliste de pantalla completa. Vuelve a neutral para habilitar.');
    report('Orientación liberada. ' + fallback);
  }, { signal });

  button.addEventListener('click', async () => {
    if (busy) return;
    if (typeof orientation?.lock !== 'function' || typeof orientation.unlock !== 'function') {
      report('Este navegador no ofrece bloqueo vertical. ' + fallback);
      return;
    }
    busy = true;
    try {
      if (locked) {
        reset();
        onExit('Orientación liberada. Vuelve a neutral para habilitar.');
        await closeFullscreen();
        if (!signal.aborted) report('Orientación liberada. ' + fallback);
        return;
      }
      if (!document.fullscreenElement && document.fullscreenEnabled !== false && root.requestFullscreen) {
        await root.requestFullscreen();
        ownsFullscreen = document.fullscreenElement === root;
      }
      if (signal.aborted) { await closeFullscreen(); return; }
      const fullscreen = document.fullscreenElement;
      lockRequested = true;
      await orientation.lock('portrait-primary');
      if (signal.aborted || (fullscreen && document.fullscreenElement !== fullscreen)) {
        reset();
        return;
      }
      locked = true;
      button.textContent = 'Soltar vertical';
      report('Orientación bloqueada en vertical.');
    } catch {
      reset();
      if (!signal.aborted) report('El navegador no confirmó el bloqueo vertical. ' + fallback);
      await closeFullscreen().catch(() => {});
    } finally {
      busy = false;
    }
  }, { signal });

  signal.addEventListener('abort', () => {
    reset();
    void closeFullscreen().catch(() => {});
  }, { once: true });
}
