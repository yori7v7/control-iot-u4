import { ApiClient } from './ApiClient.js';
import { maintainLease, OWNER_WINDOW_MS } from './physical-heartbeat.js';

let ownerSeen = 0;
self.addEventListener('message', ({ data }) => {
  ownerSeen = Date.now();
  if (data.type !== 'start') return;
  const api = new ApiClient({ ...data.configuration, operatorApiKey: '' });
  const ownerAlive = () => Date.now() - ownerSeen < OWNER_WINDOW_MS;
  maintainLease(api, data.permit, data.grantedSince, reason => {
    self.postMessage({ reason });
    if (!ownerAlive()) void api.releasePhysicalControl(data.permit).catch(() => {});
  }, { ownerAlive });
});
