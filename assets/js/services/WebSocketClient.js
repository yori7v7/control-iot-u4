import { CONFIG } from '../config.js';
import {
  isCode, isEntityId, isMilliseconds, isName, isNullableText, isNullableTimestamp, isRecord,
} from '../models/validation.js';

const DEMO_EVENTS = new Set(['demo_inicio', 'demo_movimiento', 'demo_fin', 'demo_cancelada', 'demo_error']);
const MAX_EVENT_LENGTH = 16384;
const MAX_RECENT_IDS = 256;

function isNullableCode(value) {
  return value === null || isCode(value);
}

function isInitialState(state, vehicleId) {
  return state === null || (isRecord(state) && state.id_vehiculo === vehicleId &&
    isName(state.vehiculo) && (state.id_comando === null || isEntityId(state.id_comando)) &&
    isNullableText(state.comando) && isNullableCode(state.codigo) &&
    typeof state.conectado === 'boolean' && isNullableTimestamp(state.fecha_actualizacion));
}

function isEvent(event, vehicleId) {
  if (!isRecord(event) || event.id_vehiculo !== vehicleId || !isNullableTimestamp(event.timestamp)) return false;
  if (event.id_evento !== undefined &&
      (typeof event.id_evento !== 'string' || event.id_evento.length === 0 || event.id_evento.length > 128)) {
    return false;
  }

  if (event.tipo_evento === 'estado_actual') {
    return isNullableText(event.comando) && isNullableCode(event.codigo) && isInitialState(event.estado, vehicleId);
  }
  if (event.tipo_evento === 'movimiento') {
    return isEntityId(event.id_comando) && isName(event.comando) && isCode(event.codigo) &&
      typeof event.conectado === 'boolean' && event.origen === 'API' &&
      (event.duracion_ms === undefined || (isMilliseconds(event.duracion_ms) && event.duracion_ms <= 10000));
  }
  if (['despachado', 'ack_dispositivo'].includes(event.tipo_evento)) {
    return typeof event.id_movimiento === 'string' && /^[0-9a-f]{32}$/.test(event.id_movimiento) &&
      isCode(event.codigo) && isMilliseconds(event.duracion_ms) && event.duracion_ms <= 12000 &&
      typeof event.timestamp === 'string';
  }
  if (!DEMO_EVENTS.has(event.tipo_evento) || !isEntityId(event.id_demo) || !isNullableText(event.nombre_demo)) {
    return false;
  }
  if (event.tipo_evento === 'demo_movimiento') {
    return isEntityId(event.id_demo_movimiento) && isEntityId(event.id_comando) &&
      isName(event.comando) && isCode(event.codigo) && isEntityId(event.orden) &&
      isMilliseconds(event.duracion_ms) && isMilliseconds(event.pausa_ms) &&
      typeof event.conectado === 'boolean';
  }
  return isNullableText(event.mensaje);
}

export class WebSocketClient {
  #url;
  #vehicleId;
  #getProtocols;
  #generation = 0;
  #WebSocket;
  #onState;
  #onEvent;
  #onInvalid;
  #retryBaseMs;
  #retryMaxMs;
  #handshakeTimeoutMs;
  #expectedProtocol;
  #running = false;
  #retryTimer = null;
  #attempts = 0;
  #connection = null;
  #state = 'disconnected';
  #recentIds = new Set();
  #turnSequence = 0;

  constructor({
    url = CONFIG.wsUrl, vehicleId = CONFIG.vehicleId, WebSocketImpl = globalThis.WebSocket,
    onState, onEvent, onInvalid = () => {}, getProtocols = null,
    retryBaseMs = 1000, retryMaxMs = 30000, handshakeTimeoutMs = 7000, expectedProtocol,
  }) {
    const parsed = new URL(url);
    const local = parsed.protocol === 'ws:' && parsed.hostname === '127.0.0.1' && parsed.port === '8043';
    if ((!local && parsed.protocol !== 'wss:') || parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new TypeError('La dirección WebSocket debe ser WSS y no incluir credenciales.');
    }
    if (!isEntityId(vehicleId)) throw new TypeError('El identificador del vehículo no es válido.');
    this.#url = parsed.href;
    this.#vehicleId = vehicleId;
    this.#WebSocket = WebSocketImpl;
    this.#getProtocols = getProtocols;
    this.#onState = onState;
    this.#onEvent = onEvent;
    this.#onInvalid = onInvalid;
    this.#retryBaseMs = retryBaseMs;
    this.#retryMaxMs = retryMaxMs;
    this.#handshakeTimeoutMs = handshakeTimeoutMs;
    this.#expectedProtocol = expectedProtocol;
  }

  get state() {
    return this.#state;
  }

  controlTurn(permit, { timeoutMs = 4200, signal } = {}) {
    const connection = this.#connection;
    const fail = () => Object.assign(new Error('El canal de turno no está disponible.'), { kind: 'network' });
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (!connection?.turns || connection.socket.readyState !== 1) return Promise.reject(fail());
    const intento = ++this.#turnSequence;
    return new Promise((resolve, reject) => {
      const abort = () => finish(signal.reason);
      const finish = (error, proof) => {
        if (!connection.pendingTurns.delete(intento)) return;
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (error) reject(error);
        else resolve(proof);
      };
      // The renewal coordinator owns its deadline. Acquisition has its own timeout.
      const timer = signal ? undefined : setTimeout(() => {
        finish(Object.assign(new Error('El servidor aún no confirmó el turno.'), { kind: 'timeout' }));
      }, timeoutMs);
      connection.pendingTurns.set(intento, { finish, permit });
      signal?.addEventListener('abort', abort, { once: true });
      try {
        connection.socket.send(JSON.stringify({
          tipo: permit ? 'turno_renovar' : 'turno_adquirir', intento, permiso_control: permit,
        }));
      } catch {
        finish(fail());
      }
    });
  }

  start() {
    if (this.#running) return;
    this.#running = true;
    this.#attempts = 0;
    this.#setState('connecting');
    this.#connect();
  }

  stop() {
    this.#running = false;
    this.#generation += 1;
    clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
    this.#release();
    this.#recentIds.clear();
    this.#setState('disconnected');
  }

  #setState(state) {
    if (this.#state === state) return;
    this.#state = state;
    this.#onState(state);
  }

  async #connect() {
    if (!this.#running) return;
    const generation = ++this.#generation;
    let socket;
    try {
      const protocols = this.#getProtocols && await this.#getProtocols();
      if (!this.#running || generation !== this.#generation) return;
      socket = protocols ? new this.#WebSocket(this.#url, protocols) : new this.#WebSocket(this.#url);
    } catch {
      if (this.#running && generation === this.#generation) this.#retry();
      return;
    }

    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    const connection = {
      socket, listeners, openedAt: null,
      turns: false, pendingTurns: new Map(),
      timer: setTimeout(() => this.#lost(connection), this.#handshakeTimeoutMs),
    };
    this.#connection = connection;
    socket.addEventListener('open', () => {
      if (this.#expectedProtocol && socket.protocol !== this.#expectedProtocol) {
        this.#lost(connection);
        return;
      }
      if (!this.#expectedProtocol) clearTimeout(connection.timer);
      connection.openedAt = Date.now();
      this.#setState('connected');
    }, options);
    socket.addEventListener('message', message => this.#receive(message.data), options);
    socket.addEventListener('close', () => this.#lost(connection), options);
    socket.addEventListener('error', () => this.#lost(connection), options);
  }

  #lost(connection) {
    if (connection !== this.#connection) return;
    if (connection.openedAt !== null && Date.now() - connection.openedAt >= 10000) this.#attempts = 0;
    this.#release();
    this.#retry(connection.openedAt === null ? 'reconnecting' : 'disconnected');
  }

  #release() {
    if (!this.#connection) return;
    const { socket, listeners, timer, pendingTurns } = this.#connection;
    this.#connection = null;
    for (const pending of pendingTurns.values()) {
      pending.finish(Object.assign(new Error('WSS desconectado.'), { kind: 'network' }));
    }
    clearTimeout(timer);
    listeners.abort();
    if (socket.readyState < 2) socket.close();
  }

  #retry(state = 'reconnecting') {
    if (!this.#running) return;
    const delay = Math.min(this.#retryBaseMs * 2 ** this.#attempts, this.#retryMaxMs);
    this.#attempts = Math.min(this.#attempts + 1, 16);
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      this.#setState('reconnecting');
      this.#connect();
    }, delay);
    this.#setState(state);
  }

  #receive(data) {
    let event;
    try {
      if (typeof data === 'string' && data.length <= MAX_EVENT_LENGTH) event = JSON.parse(data);
    } catch {
      // A malformed frame does not affect socket availability.
    }
    if (event?.tipo_evento === 'turno_fisico' && event.id_vehiculo === this.#vehicleId && this.#connection?.turns) {
      const pending = this.#connection.pendingTurns.get(event.intento);
      if (!pending) return;
      if (event.resultado === 'ok' && /^[A-Za-z0-9_-]{43}$/.test(event.permiso_control) &&
          (!pending.permit || pending.permit === event.permiso_control) &&
          Number.isInteger(event.vigencia_ms) && event.vigencia_ms > 0 && event.vigencia_ms <= 3500) {
        pending.finish(undefined, { permiso_control: event.permiso_control, vigencia_ms: event.vigencia_ms,
          procesamiento_ms: event.procesamiento_ms });
      } else {
        pending.finish(Object.assign(new Error('El servidor no confirmó el turno.'),
          { status: event.resultado === 'temporal' ? 503 : 409 }));
      }
      return;
    }
    if (!isEvent(event, this.#vehicleId)) {
      this.#onInvalid('Se ignoró un evento WSS con formato inválido.');
      return;
    }
    if (this.#expectedProtocol && event.tipo_evento === 'estado_actual') {
      clearTimeout(this.#connection?.timer);
      if (this.#connection) this.#connection.turns = event.turno_fisico_wss === true;
    }
    if (event.id_evento !== undefined) {
      if (this.#recentIds.has(event.id_evento)) return;
      this.#recentIds.add(event.id_evento);
      if (this.#recentIds.size > MAX_RECENT_IDS) this.#recentIds.delete(this.#recentIds.values().next().value);
    }
    this.#onEvent(event);
  }
}
