import { ApiClient } from './ApiClient.js';
import { maintainLease, leaseClock, OWNER_WINDOW_MS, renewWithFallback } from './physical-heartbeat.js?v=3';

let ownerSeen = 0;
let sequence = 0;
let pending;

function askPage(permit, { timeoutMs }) {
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

self.addEventListener('message', ({ data }) => {
  if (data.type === 'result') {
    if (pending?.id !== data.id) return;
    const { timer, resolve, reject } = pending;
    pending = undefined;
    clearTimeout(timer);
    if (data.proof) resolve(data.proof);
    else reject(Object.assign(new Error('Renovación WSS sin confirmar.'), { status: data.status }));
    return;
  }
  ownerSeen = leaseClock();
  if (data.type !== 'start') return;
  const api = new ApiClient({ ...data.configuration, operatorApiKey: '' });
  const ownerAlive = () => leaseClock() - ownerSeen < OWNER_WINDOW_MS;
  self.postMessage({ type: 'ready' });
  maintainLease(renewWithFallback(api, data.useSocket ? askPage : undefined), data.permit, data.grantedSince, reason => {
    self.postMessage({ type: 'lost', reason });
    if (!ownerAlive()) void api.releasePhysicalControl(data.permit).catch(() => {});
  }, { ownerAlive, clock: leaseClock, initialUntil: data.initialUntil,
    onProof: until => self.postMessage({ type: 'proof', until }) });
});
