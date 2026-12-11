import { ApiClient } from './ApiClient.js';
import { maintainLease, leaseClock, OWNER_WINDOW_MS, renewWithFallback } from './physical-heartbeat.js?v=4';

let ownerSeen = 0;
let sequence = 0;
let pending;
let ownerProbe;
const ownerAlive = () => leaseClock() - ownerSeen < OWNER_WINDOW_MS;

function askPage(_permit, { timeoutMs }) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending = undefined;
      reject(Object.assign(new Error('WSS no confirmó el turno.'), { kind: 'timeout' }));
    }, timeoutMs);
    pending = { id, timer, resolve, reject };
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
    const { timer, resolve, reject } = pending;
    pending = undefined;
    clearTimeout(timer);
    if (data.proof) {
      observe(data.at);
      resolve(data.proof);
    } else reject(Object.assign(new Error('Renovación WSS sin confirmar.'), { status: data.status }));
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
