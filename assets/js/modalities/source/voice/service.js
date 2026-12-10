import { MAX_AUDIO_BYTES } from './config.js';
import { checkedProposal, normalizeTimedDirection, textProposal } from './proposal.js';
import phrases from './phrases.js';

export function createVoiceService({ providerBase, local, fetchImpl = globalThis.fetch }) {
  return {
    async health(signal) {
      const response = await fetchImpl(providerBase + '/health', {
        credentials: 'omit', cache: 'no-store', redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
      });
      if (!response.ok) return false;
      const { status, providers } = await response.json();
      return status === 'ok' && providers?.groq?.configurado === true;
    },
    async interpret(blob, token, signal, mode) {
      if (!local && !token) throw new Error('Inicia sesión como comprador para usar la IA.');
      if (blob.size <= 0 || blob.size > MAX_AUDIO_BYTES) throw new Error('Tamaño de audio fuera de rango.');
      const fields = new FormData();
      const extensions = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a' };
      fields.append('audio', blob, 'voz.' + (extensions[blob.type.split(';')[0]] ?? 'wav'));
      fields.append('proveedor', 'groq');
      fields.append('modo', mode);
      const response = await fetchImpl(providerBase + '/interpret', {
        method: 'POST', body: fields, headers: local ? {} : { Authorization: 'Bearer ' + token },
        credentials: 'omit', redirect: 'error', cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(46000)]),
      });
      const value = await response.json();
      if (!response.ok) throw new Error(typeof value?.detail === 'string' && value.detail.length <= 180
        ? value.detail : 'Falló la interpretación del servicio de voz.');
      const proposal = checkedProposal(value, mode);
      const diagnostic = response.headers.get('X-Voice-Diagnostic');
      // The existing service sometimes abstains before classification when a time
      // modifier separates the verb and its lateral complement. Recover only that
      // syntactic construction for local DEMO. Other rejections remain authoritative.
      if (!proposal.valido && diagnostic === 'intencion_no_verificable' &&
        normalizeTimedDirection(proposal.transcripcion, phrases)) {
        const repaired = textProposal(proposal.transcripcion, phrases, mode);
        if (repaired.valido && [5, 6, 9, 10].includes(repaired.codigo)) {
          return { proposal: repaired, recovered: true };
        }
      }
      return { proposal, recovered: false };
    },
  };
}
