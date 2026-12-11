export const OWNER_PULSE_MS = 300;
export const OWNER_WINDOW_MS = 1800;
export const LEASE_MS = 3500; // The installed server remains the authority.
const INTERVAL_MS = 650;
const RETRY_MS = 140;
const REQUEST_MS = 2400;
export const leaseClock = () => performance.timeOrigin + performance.now();

export function leaseDeadline(proof, started, received = leaseClock()) {
  if (!Number.isInteger(proof.vigencia_ms)) return started + LEASE_MS;
  const processing = Number.isInteger(proof.procesamiento_ms)
    ? Math.max(0, Math.min(received - started, proof.procesamiento_ms)) : 0;
  return started + processing + Math.max(0, Math.min(LEASE_MS, proof.vigencia_ms));
}

export function maintainLease(api, permit, grantedSince, onLost, {
  ownerAlive = () => true, confirmOwner = async () => false, clock = Date.now,
  initialUntil = grantedSince + LEASE_MS, onProof = () => {},
} = {}) {
  const scope = new AbortController();
  let expires = initialUntil;
  let timer = setTimeout(renew, delay(grantedSince));

  function delay(started) {
    return Math.max(0, Math.min(started + INTERVAL_MS, expires - RETRY_MS) - clock());
  }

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
    const started = clock();
    const budget = expires - started;
    if (budget <= 0) { fail('Venció el turno físico.'); return; }
    try {
      const result = await api.maintainPhysicalControl(permit, {
        signal: scope.signal, timeoutMs: Math.min(REQUEST_MS, budget),
      });
      if (scope.signal.aborted) return;
      if (result.permiso_control !== permit) {
        fail('La respuesta de renovación no corresponde al turno físico.');
        return;
      }
      if (!ownerAlive()) {
        const remaining = expires - clock();
        const confirmed = remaining > 0 && await confirmOwner(remaining);
        if (scope.signal.aborted) return;
        if (!confirmed || !ownerAlive() || clock() >= expires) {
          fail('La página dejó de responder antes de confirmar la renovación.');
          return;
        }
      }
      // A reply confirms that the server renewed this exact permit before it expired.
      expires = leaseDeadline(result, started, clock());
      if (expires <= clock()) { fail('Venció el turno físico.'); return; }
      onProof(expires);
      timer = setTimeout(renew, delay(started));
    } catch (error) {
      if (scope.signal.aborted) return;
      const transient = ['timeout', 'network'].includes(error.kind) || [502, 503, 504].includes(error.status);
      if (transient && ownerAlive() && clock() + RETRY_MS < expires) {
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

export function renewWithFallback(api, renew) {
  if (!renew) return api;
  return { async maintainPhysicalControl(token, options) {
    const started = leaseClock();
    try { return await renew(token, { timeoutMs: Math.min(900, options.timeoutMs) }); }
    catch (error) {
      if (![undefined, 502, 503, 504].includes(error.status)) throw error;
      const remaining = options.timeoutMs - (leaseClock() - started);
      if (remaining <= 0 || options.signal.aborted) throw error;
      return api.maintainPhysicalControl(token, { ...options, timeoutMs: remaining });
    }
  } };
}

export function startBrowserHeartbeat(configuration, api, permit, grantedSince, onLost, {
  ownerAlive, renew, initialUntil, onProof,
}) {
  const settings = { ownerAlive, initialUntil, onProof, clock: leaseClock };
  const pageApi = renewWithFallback(api, renew);
  let worker;
  try {
    worker = new Worker(new URL('./physical-heartbeat-worker.js?v=4', import.meta.url), { type: 'module' });
  } catch {
    return maintainLease(pageApi, permit, grantedSince, onLost, settings);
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
    closeRenewal = maintainLease(pageApi, permit, grantedSince, fail, settings);
  }

  const boot = setTimeout(usePage, OWNER_PULSE_MS * 2);
  const pulse = setInterval(() => {
    if (!ownerAlive()) fail('La conexión o la sesión dejaron de estar activas.');
    else worker.postMessage({ type: 'pulse', at: leaseClock() });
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
    else if (data.type === 'proof') onProof(data.until);
    else if (data.type === 'owner_probe' && ownerAlive()) {
      worker.postMessage({ type: 'pulse', at: leaseClock(), probe: data.id });
    }
    else if (data.type === 'renew' && renew && ownerAlive()) {
      void renew(permit, { timeoutMs: data.timeoutMs }).then(
        proof => {
          if (closed) return;
          if (!ownerAlive()) { fail('La conexión o la sesión dejaron de estar activas.'); return; }
          worker.postMessage({ type: 'result', id: data.id, proof, at: leaseClock() });
        },
        error => { if (!closed) worker.postMessage({ type: 'result', id: data.id, status: error.status }); },
      );
    }
  });
  worker.postMessage({ type: 'start', configuration, permit, grantedSince, initialUntil,
    useSocket: Boolean(renew), at: leaseClock() });
  return close;
}
