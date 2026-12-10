import { MAX_AUDIO_BYTES } from './config.js';
import { checkedProposal } from './proposal.js';

const diagnostics = Object.freeze({
  sin_instruccion: 'No se detectó una instrucción en el audio.',
  intencion_no_verificable: 'El servidor no pudo verificar una sola orden en la transcripción.',
  rechazo_modelo: 'Groq no reconoció una sola orden válida.',
  discrepancia_semantica: 'La interpretación de Groq no coincidió con la validación del servidor.',
  sin_permiso: 'El catálogo autorizado de la unidad no permite esa orden.',
  duracion_fuera_rango: 'La duración está fuera del rango del modo seleccionado.',
});
const errors = Object.freeze({
  401: 'La sesión de comprador expiró o no es válida. Inicia sesión en Acceso.',
  403: 'La solicitud requiere una cuenta de comprador autorizada para la unidad 1 y el origen permitido.',
  408: 'La carga de audio agotó el tiempo de espera.',
  413: 'La grabación supera el tamaño permitido.',
  415: 'Formato de grabación incompatible.',
  422: 'El servidor rechazó el audio o el modo seleccionado.',
  429: 'El servicio alcanzó su límite de solicitudes. Espera antes de volver a grabar.',
  502: 'El servicio no pudo obtener una interpretación válida del proveedor.',
  503: 'El servicio de voz o la autorización no están disponibles.',
  504: 'Groq agotó el tiempo de espera.',
});

export function createVoiceService({ providerBase, local, fetchImpl = globalThis.fetch }) {
  const healthTimeoutMs = local ? 3000 : 8000;
  let lastCheck;
  let pendingCheck;

  async function checkHealth() {
    const response = await fetchImpl(providerBase + '/health', {
      credentials: 'omit', cache: 'no-store', redirect: 'error',
      signal: AbortSignal.timeout(healthTimeoutMs),
    });
    if (!response.ok) return { configured: false };
    const { status, providers } = await response.json();
    const value = { configured: status === 'ok' && providers?.groq?.configurado === true,
      connectivity: providers?.groq?.conectividad };
    if (value.configured) lastCheck = { value, until: Date.now() + 30000 };
    return value;
  }

  return {
    async health(signal) {
      signal?.throwIfAborted();
      if (lastCheck?.until > Date.now()) return lastCheck.value;
      pendingCheck ??= checkHealth().finally(() => { pendingCheck = undefined; });
      const result = await pendingCheck;
      signal?.throwIfAborted();
      return result;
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
      if (!response.ok) throw new Error(errors[response.status] ?? 'Falló la interpretación del servicio de voz.');
      const value = await response.json().catch(error => {
        if (error.name === 'AbortError' || error.name === 'TimeoutError') throw error;
        throw new Error('El servicio de voz devolvió una respuesta no válida.');
      });
      const proposal = checkedProposal(value, mode);
      const diagnostic = response.headers.get('X-Voice-Diagnostic');
      const rejection = !proposal.valido && Object.hasOwn(diagnostics, diagnostic) ? diagnostics[diagnostic] : '';
      return { proposal, rejection };
    },
  };
}
