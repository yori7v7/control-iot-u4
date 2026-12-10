export const OWNER_PULSE_MS = 300;
export const OWNER_WINDOW_MS = 1800;
const LEASE_MS = 3500; // The installed server remains the authority.
const INTERVAL_MS = 650;
const RETRY_MS = 140;
const REQUEST_MS = 2400;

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
        signal: scope.signal, timeoutMs: Math.min(REQUEST_MS, budget),
      });
      if (scope.signal.aborted) return;
      if (result.permiso_control !== permit || !ownerAlive()) {
        fail('El turno físico dejó de estar vigente.');
        return;
      }
      // A reply confirms that the server renewed this exact permit before it expired.
      expires = started + LEASE_MS;
      timer = setTimeout(renew, Math.max(0, started + INTERVAL_MS - Date.now()));
    } catch (error) {
      if (scope.signal.aborted) return;
      const transient = ['timeout', 'network'].includes(error.kind) || [502, 503, 504].includes(error.status);
      if (transient && ownerAlive() && Date.now() + RETRY_MS < expires) {
        timer = setTimeout(renew, RETRY_MS);
      } else {
        fail(error.status === 409 ? 'El servidor revocó el turno físico.'
          : transient ? 'No se pudo renovar el turno físico dentro del plazo.'
            : 'No se pudo renovar el turno físico.');
      }
    }
  }
  return close;
}

export function startBrowserHeartbeat(configuration, api, permit, grantedSince, onLost, ownerAlive) {
  let worker;
  try {
    worker = new Worker(new URL('./physical-heartbeat-worker.js?v=2', import.meta.url), { type: 'module' });
  } catch {
    return maintainLease(api, permit, grantedSince, onLost, { ownerAlive });
  }
  let closeRenewal;
  let closed = false;
  let workerReady = false;

  function stopWorker() {
    clearTimeout(boot);
    clearInterval(pulse);
    worker.terminate();
  }

  function close() {
    closed = true;
    stopWorker();
    closeRenewal?.();
  }

  function fail(reason) {
    if (closed) return;
    close();
    onLost(reason);
  }

  function usePage() {
    if (closed || closeRenewal) return;
    stopWorker();
    closeRenewal = maintainLease(api, permit, grantedSince, fail, { ownerAlive });
  }

  const boot = setTimeout(usePage, OWNER_PULSE_MS * 2);
  const pulse = setInterval(() => {
    if (!ownerAlive()) fail('La conexión o la sesión dejaron de estar activas.');
    else worker.postMessage({ type: 'pulse' });
  }, OWNER_PULSE_MS);
  worker.addEventListener('error', () => {
    if (workerReady) fail('Se interrumpió la supervisión del turno físico.');
    else usePage();
  });
  worker.addEventListener('message', ({ data }) => {
    if (closed || closeRenewal) return;
    if (data.type === 'ready') {
      workerReady = true;
      clearTimeout(boot);
    }
    else if (data.type === 'lost') fail(data.reason);
  });
  worker.postMessage({ type: 'start', configuration, permit, grantedSince });
  return close;
}
