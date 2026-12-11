export const OWNER_PULSE_MS = 300;
export const OWNER_WINDOW_MS = 1800;
export const LEASE_MS = 3500; // The installed server remains the authority.
const INTERVAL_MS = 650;
const RETRY_MS = 140;
const REQUEST_MS = 2400;
const BACKUP_DELAY_MS = 900;
export const leaseClock = () => performance.timeOrigin + performance.now();
const isTransient = error => ['timeout', 'network'].includes(error.kind) || [502, 503, 504].includes(error.status);
const timeout = () => Object.assign(new Error('El servidor aún no confirmó el turno.'), { kind: 'timeout' });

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
      if (clock() >= expires) { fail('Venció el turno físico.'); return; }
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
      const received = clock();
      const sent = Math.min(received, Math.max(started, result.sentAt ?? started));
      expires = leaseDeadline(result, sent, received);
      if (expires <= received) { fail('Venció el turno físico.'); return; }
      onProof(expires);
      timer = setTimeout(renew, delay(started));
    } catch (error) {
      if (scope.signal.aborted) return;
      const transient = isTransient(error);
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

export function renewWithFallback(api, renew, clock = leaseClock) {
  if (!renew) return api;
  return { maintainPhysicalControl(token, { signal, timeoutMs }) {
    const until = clock() + timeoutMs;
    const attempt = new AbortController();
    return new Promise((resolve, reject) => {
      let finished = false;
      let backupStarted = false;
      let failures = 0;
      const deadline = setTimeout(() => finish(timeout()), timeoutMs);
      const hedge = setTimeout(startBackup, BACKUP_DELAY_MS);
      const cancel = () => finish(signal.reason);

      function finish(error, proof) {
        if (finished) return;
        finished = true;
        clearTimeout(hedge);
        clearTimeout(deadline);
        signal?.removeEventListener('abort', cancel);
        attempt.abort();
        if (error) reject(error);
        else resolve(proof);
      }

      async function request(send, primary) {
        const sentAt = clock();
        if (sentAt >= until) { finish(timeout()); return; }
        try {
          const proof = await send(token, { timeoutMs: until - sentAt, signal: attempt.signal });
          if (clock() >= until) finish(timeout());
          else finish(undefined, { ...proof, sentAt });
        } catch (error) {
          if (finished) return;
          if (!isTransient(error) || ++failures === 2) finish(error);
          else if (primary) startBackup();
        }
      }

      function startBackup() {
        if (finished || backupStarted || clock() >= until) return;
        backupStarted = true;
        void request(api.maintainPhysicalControl.bind(api), false);
      }

      if (signal?.aborted) cancel();
      else {
        signal?.addEventListener('abort', cancel, { once: true });
        void request(renew, true);
      }
    });
  } };
}

export function startBrowserHeartbeat(configuration, api, permit, grantedSince, onLost, {
  ownerAlive, renew, initialUntil, onProof,
}) {
  const settings = { ownerAlive, initialUntil, onProof, clock: leaseClock };
  const pageApi = renewWithFallback(api, renew);
  let worker;
  try {
    worker = new Worker(new URL('./physical-heartbeat-worker.js?v=5', import.meta.url), { type: 'module' });
  } catch {
    return maintainLease(pageApi, permit, grantedSince, onLost, settings);
  }
  let closeRenewal;
  let closed = false;
  let workerReady = false;
  let relay;

  function cancelRelay() {
    relay?.controller.abort();
    relay = undefined;
  }

  function stopWorker() {
    clearTimeout(boot);
    clearInterval(pulse);
    cancelRelay();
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
    else if (data.type === 'renew_cancel' && relay?.id === data.id) {
      cancelRelay();
    }
    else if (data.type === 'renew' && renew && ownerAlive()) {
      cancelRelay();
      const request = relay = { id: data.id, controller: new AbortController() };
      void renew(permit, { timeoutMs: data.timeoutMs, signal: request.controller.signal }).then(
        proof => {
          if (relay !== request) return;
          relay = undefined;
          if (!ownerAlive()) { fail('La conexión o la sesión dejaron de estar activas.'); return; }
          worker.postMessage({ type: 'result', id: data.id, proof, at: leaseClock() });
        },
        error => {
          if (relay !== request) return;
          relay = undefined;
          worker.postMessage({ type: 'result', id: data.id, status: error.status, kind: error.kind });
        },
      );
    }
  });
  worker.postMessage({ type: 'start', configuration, permit, grantedSince, initialUntil,
    useSocket: Boolean(renew), at: leaseClock() });
  return close;
}
