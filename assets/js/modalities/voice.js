import { CONFIG } from '../config.js';
import { CommandController } from './source/voice/command-controller.js';
import { AudioManager } from './source/voice/audio-manager.js';
import { checkedProposal, textProposal } from './source/voice/proposal.js';
import { createVoiceService } from './source/voice/service.js';
import phrases from './source/voice/phrases.js';
import { formatCommandName } from '../ui/commandLabels.js';
import { TWIN_COMMANDS } from '../twin/twin-motion.js';

const local = ['127.0.0.1', 'localhost'].includes(globalThis.location?.hostname);
const providerBase = local ? '/voice/lab' : CONFIG.apiUrl + '/voice';
const voiceService = createVoiceService({ providerBase, local });
export const remoteVoiceHealth = local ? undefined : async ({ signal }) => {
  const { configured, connectivity } = await voiceService.health(signal);
  return { providers: { groq: { configurado: configured, conectividad: connectivity } } };
};

export function mountVoice(panel, source, wake, { voiceToken = () => '',
  service = voiceService, Recorder = AudioManager, onMicrophoneSettled = () => {} } = {}) {
  const get = name => panel.querySelector(`[data-${name}]`);
  const record = get('record');
  const finish = get('finish-recording');
  const check = get('check-voice');
  const mode = get('voice-mode');
  const text = get('transcript');
  const propose = get('propose');
  const confirm = get('confirm');
  const countdown = get('voice-countdown');
  const health = get('voice-health');
  const status = get('voice-status');
  const wave = get('waveform');
  const context = wave.getContext('2d');
  const listener = { signal: source.signal };
  let available = false;
  let operation;
  let permit;
  let healthRequest;
  let microphonePending = false;
  const proposals = new CommandController({
    now: () => performance.now(),
    change(state, message) {
      if (message) status.textContent = message;
      updateButtons(state);
    },
  });

  function updateButtons(state = proposals.state) {
    const busy = state === 'GRABANDO' || state === 'INTERPRETANDO';
    record.disabled = busy || !available || (!local && !voiceToken());
    finish.disabled = state !== 'GRABANDO' || !recorder.run?.recorder;
    propose.disabled = busy;
    confirm.disabled = state !== 'PROPUESTA';
  }

  function draw(samples, elapsed = 0) {
    const w = wave.width, h = wave.height;
    context.clearRect(0, 0, w, h);
    context.beginPath();
    context.strokeStyle = '#ff94a9';
    context.lineWidth = 2;
    if (samples) {
      for (let index = 0; index < samples.length; index += 1) {
        const x = index * w / (samples.length - 1);
        const y = h * (1 - samples[index]) / 2;
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
    } else {
      context.moveTo(0, h / 2);
      context.lineTo(w, h / 2);
    }
    context.stroke();
    if (samples) {
      const value = `${(elapsed / 1000).toFixed(1)} s de audio`;
      if (countdown.textContent !== value) countdown.textContent = value;
    }
  }

  function reset(message = 'Orden de voz descartada.') {
    operation?.controller.abort();
    operation = undefined;
    permit = undefined;
    recorder.cancel();
    proposals.reset('DESARMADO', message);
    countdown.textContent = '';
    draw();
  }

  function current(run) {
    return run && operation === run && source.alive() && source.ticket() === run.ticket &&
      proposals.current(run.generation) && !run.controller.signal.aborted;
  }

  function offer(run, data, origin, rejection = '') {
    if (!current(run)) return;
    text.value = data.transcripcion;
    if (data.valido && data.codigo === 0) {
      source.send(0, { ticket: run.ticket });
      reset('DETENER reconocido.');
    } else if (proposals.offer(run.generation, data, origin, false)) {
      permit = run.ticket;
      const command = formatCommandName(TWIN_COMMANDS[data.codigo]);
      const duration = data.duracion_ms ? ` · ${data.duracion_ms} ms` : '';
      status.textContent = `${origin} · ${command}${duration}. Confirma una vez.`;
    } else {
      countdown.textContent = '';
      if (rejection) status.textContent = rejection;
    }
    wake();
  }

  const recorder = new Recorder({
    frame: draw,
    started: () => { status.textContent = 'Grabando. Pulsa Interpretar audio al terminar.'; updateButtons(); },
    failed(generation, message) {
      if (operation?.generation === generation && current(operation)) reset(message);
    },
    async captured(generation, blob) {
      const run = operation;
      if (run?.generation !== generation || !current(run)) return;
      countdown.textContent = '';
      draw();
      proposals.set('INTERPRETANDO', 'Consultando Whisper y Groq…');
      try {
        const { proposal, rejection } = await service.interpret(blob, voiceToken(), run.controller.signal, run.mode);
        offer(run, proposal, 'Groq', rejection);
      } catch (error) {
        if (current(run)) reset(error.name === 'TimeoutError'
          ? 'El servicio de voz agotó el tiempo de espera.' : 'Voz no disponible. ' + error.message);
      }
    },
  });

  async function refresh() {
    if (healthRequest && !healthRequest.signal.aborted) return;
    const request = new AbortController();
    healthRequest = request;
    check.disabled = true;
    health.textContent = local ? 'Comprobando laboratorio local…' : 'Comprobando servicio de IA HTTPS…';
    let connectivity;
    try {
      const provider = await service.health(request.signal);
      if (!request.signal.aborted) {
        available = provider.configured;
        connectivity = provider.connectivity;
      }
    } catch {
      if (!request.signal.aborted) available = false;
    } finally {
      if (healthRequest === request) healthRequest = undefined;
      if (source.alive() && !request.signal.aborted) {
        if (!available) {
          health.textContent = local ? 'Laboratorio local de Groq no disponible.' : 'Servicio de IA remoto no disponible.';
        } else {
          const provider = connectivity === 'respuesta_observada' ? 'El servicio registró una respuesta de Groq.'
            : connectivity === 'fallo_observado' ? 'El último intento con Groq registró un error.'
              : 'Groq configurado. Conectividad del proveedor aún sin verificar.';
          health.textContent = local || voiceToken() ? provider : `${provider} Entra como comprador en Acceso.`;
        }
        check.disabled = false;
        updateButtons();
      }
    }
  }

  function begin(state) {
    const generation = proposals.begin(state);
    if (generation === null) return;
    const run = { generation, controller: new AbortController(), ticket: source.ticket(), mode: mode.value };
    operation = run;
    return run;
  }

  record.addEventListener('click', () => {
    if (record.disabled || !source.enabled() || source.stopping()) return;
    source.neutralize();
    if (source.stopping()) {
      status.textContent = 'DETENER solicitado. Inicia la grabación cuando se confirme.';
      return;
    }
    const run = begin('GRABANDO');
    if (!run) return;
    status.textContent = 'Solicitando micrófono…';
    microphonePending = true;
    void recorder.start(run.generation).finally(() => {
      microphonePending = false;
      if (source.alive()) onMicrophoneSettled();
    });
  }, listener);
  finish.addEventListener('click', () => recorder.finish(), listener);
  check.addEventListener('click', () => void refresh(), listener);
  mode.addEventListener('change', () => reset('Modo cambiado. Graba o evalúa otra frase.'), listener);
  text.addEventListener('input', () => { if (proposals.proposal) reset('Evalúa la frase actualizada.'); }, listener);
  propose.addEventListener('click', () => {
    const run = begin('INTERPRETANDO');
    if (run) offer(run, checkedProposal(textProposal(text.value, phrases, run.mode), run.mode), 'Prueba textual limitada');
  }, listener);
  confirm.addEventListener('click', () => {
    const result = proposals.take(false);
    if (!result) return;
    const accepted = source.send(result.codigo, { ticket: permit, durationMs: result.duracion_ms });
    reset(accepted ? 'Orden confirmada.' : 'La propuesta perdió vigencia.');
  }, listener);
  source.signal.addEventListener('abort', () => { healthRequest?.abort(); reset(); }, { once: true });
  reset('La orden de voz requiere una confirmación.');
  void refresh();
  return { reset, microphonePending: () => microphonePending, watch(now) {
    const proposal = proposals.proposal;
    if (!proposal) return false;
    if (now >= proposal.expires) { reset('La propuesta caducó.'); return false; }
    const label = `Confirma en ${Math.ceil((proposal.expires - now) / 1000)} s`;
    if (countdown.textContent !== label) countdown.textContent = label;
    return true;
  } };
}
