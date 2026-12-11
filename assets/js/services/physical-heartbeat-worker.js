import { ApiClient } from './ApiClient.js';
import { maintainLease, leaseClock, OWNER_WINDOW_MS, renewWithFallback } from './physical-heartbeat.js?v=5';

let ownerSeen = 0;
let sequence = 0;
let pending;
let ownerProbe;
const ownerAlive = () => leaseClock() - ownerSeen < OWNER_WINDOW_MS;

function askPage(_permit, { signal, timeoutMs }) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const finish = (error, proof) => {
      pending = undefined;
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve(proof);
    };
    const abort = () => {
      self.postMessage({ type: 'renew_cancel', id });
      finish(signal.reason);
    };
    pending = { id, finish };
    signal.addEventListener('abort', abort, { once: true });
    self.postMessage({ type: 'renew', id, timeoutMs });
  });
}

function confirmOwner(timeoutMs) {
  const id = ++sequence;
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      ownerProbe = undefined;
      resolve(false);
    }, timeoutMs);
    ownerProbe = { id, timer, resolve };
    self.postMessage({ type: 'owner_probe', id });
  });
}

function observe(at) {
  if (Number.isFinite(at)) ownerSeen = Math.max(ownerSeen, Math.min(at, leaseClock()));
}

self.addEventListener('message', ({ data }) => {
  if (data.type === 'result') {
    if (pending?.id !== data.id) return;
    if (data.proof) {
      observe(data.at);
      pending.finish(undefined, data.proof);
    } else pending.finish(Object.assign(new Error('Renovación WSS sin confirmar.'),
      { status: data.status, kind: data.kind }));
    return;
  }
  if (data.type === 'pulse') {
    observe(data.at);
    if (ownerProbe && ownerProbe.id === data.probe && ownerAlive()) {
      const { timer, resolve } = ownerProbe;
      ownerProbe = undefined;
      clearTimeout(timer);
      resolve(true);
    }
    return;
  }
  if (data.type !== 'start') return;
  observe(data.at);
  const api = new ApiClient({ ...data.configuration, operatorApiKey: '' });
  self.postMessage({ type: 'ready' });
  maintainLease(renewWithFallback(api, data.useSocket ? askPage : undefined), data.permit, data.grantedSince, reason => {
    self.postMessage({ type: 'lost', reason });
    if (!ownerAlive()) void api.releasePhysicalControl(data.permit).catch(() => {});
  }, { ownerAlive, confirmOwner, clock: leaseClock, initialUntil: data.initialUntil,
    onProof: until => self.postMessage({ type: 'proof', until }) });
});
