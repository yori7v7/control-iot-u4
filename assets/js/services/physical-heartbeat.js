export const OWNER_PULSE_MS = 300;
export const OWNER_WINDOW_MS = 1800;
const LEASE_MS = 3500; // The installed server remains the authority.
const INTERVAL_MS = 650;
const RETRY_MS = 140;

export function maintainLease(api, permit, grantedSince, onLost, { ownerAlive = () => true } = {}) {
  const scope = new AbortController();
  let expires = grantedSince + LEASE_MS;
  let timer = setTimeout(renew, Math.max(0, grantedSince + INTERVAL_MS - Date.now()));

  function close() {
    clearTimeout(timer);
    scope.abort();
  }

  function fail(reason) {
    close();
    onLost(reason);
  }

  async function renew() {
    if (!ownerAlive()) { fail('La página dejó de responder.'); return; }
    const started = Date.now();
    const budget = expires - started;
    if (budget <= 0) { fail('Venció el turno físico.'); return; }
    try {
      const result = await api.maintainPhysicalControl(permit, {
        signal: scope.signal, timeoutMs: Math.min(1100, budget),
      });
      if (scope.signal.aborted) return;
      if (result.permiso_control !== permit || !ownerAlive() || Date.now() >= expires) {
        fail('El turno físico dejó de estar vigente.');
        return;
      }
      expires = started + LEASE_MS;
      timer = setTimeout(renew, Math.max(0, started + INTERVAL_MS - Date.now()));
    } catch (error) {
      if (scope.signal.aborted) return;
      if (['timeout', 'network'].includes(error.kind) && ownerAlive() && Date.now() + RETRY_MS < expires) {
        timer = setTimeout(renew, RETRY_MS);
      } else {
        fail(error.status === 409 ? 'El servidor revocó el turno físico.' : 'No se pudo renovar el turno físico.');
      }
    }
  }
  return close;
}

export function startBrowserHeartbeat(configuration, permit, grantedSince, onLost, ownerAlive) {
  const worker = new Worker(new URL('./physical-heartbeat-worker.js', import.meta.url), { type: 'module' });
  function close() {
    clearInterval(pulse);
    worker.terminate();
  }
  function fail(reason) {
    close();
    onLost(reason);
  }
  const pulse = setInterval(() => {
    if (!ownerAlive()) fail('La conexión o la sesión dejaron de estar activas.');
    else worker.postMessage({ type: 'pulse' });
  }, OWNER_PULSE_MS);
  worker.addEventListener('error', () => fail('Falló la supervisión del turno físico.'));
  worker.addEventListener('message', ({ data }) => fail(data.reason));
  worker.postMessage({ type: 'start', configuration, permit, grantedSince });
  return close;
}
