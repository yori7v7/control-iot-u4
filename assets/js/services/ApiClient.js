import { BACKEND_DETAILS, CONFIG } from '../config.js';
import { MovementHistoryEntry } from '../models/MovementHistoryEntry.js';
import { VehicleState } from '../models/VehicleState.js';
import {
  isCode, isEntityId, isMilliseconds, isName, isNullableTimestamp, isRecord,
} from '../models/validation.js';

const httpMessages = {
  401: 'La API requiere una clave de control.',
  403: 'La API rechazó la clave de control.',
  404: 'El recurso solicitado no existe.',
  409: 'La API detectó un conflicto con el estado actual del recurso.',
  422: 'La API rechazó los datos de la solicitud.',
  429: 'La API recibió demasiadas solicitudes. Intenta nuevamente más tarde.',
  503: 'La API no pudo completar la operación por falta de un servicio requerido.',
};

function isOrderedDemoPlan(rows) {
  if (!Array.isArray(rows)) return false;
  const movementIds = new Set();
  let previousOrder = 0;
  for (const row of rows) {
    if (!isRecord(row) || !isEntityId(row.id_demo_movimiento) || !isEntityId(row.id_comando) ||
        !isEntityId(row.orden) || row.orden <= previousOrder || movementIds.has(row.id_demo_movimiento) ||
        !isName(row.comando) || !isCode(row.codigo) ||
        !isMilliseconds(row.duracion_ms) || !isMilliseconds(row.pausa_ms)) {
      return false;
    }
    previousOrder = row.orden;
    movementIds.add(row.id_demo_movimiento);
  }
  return true;
}

export class ApiError extends Error {
  constructor(kind, message, status = null) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
  }
}

export class ApiClient {
  #baseUrl;
  #vehicleId;
  #vehiclePath;
  #fetch;
  #timeoutMs;
  #healthTimeoutMs;
  #databaseHealthTimeoutMs;
  #simulation;
  #apiKey = '';
  #session;
  #onUnauthorized;

  constructor({
    baseUrl = CONFIG.apiUrl, vehicleId = CONFIG.vehicleId, fetchImpl,
    timeoutMs = CONFIG.requestTimeoutMs, healthTimeoutMs = CONFIG.healthTimeoutMs,
    databaseHealthTimeoutMs = CONFIG.databaseHealthTimeoutMs,
    simulation = false, operatorApiKey = CONFIG.operatorApiKey, session = '', onUnauthorized = () => {},
  } = {}) {
    const url = new URL(baseUrl);
    const local = url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port === '8043';
    if ((!local && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash) {
      throw new TypeError('La dirección de la API debe ser HTTPS y no incluir credenciales.');
    }
    if (!isEntityId(vehicleId)) throw new TypeError('El identificador del vehículo no es válido.');
    if (simulation && (!fetchImpl || fetchImpl === globalThis.fetch)) {
      throw new TypeError('La simulación requiere su propio transporte REST.');
    }

    this.#baseUrl = url.href.replace(/\/$/, '');
    this.#vehicleId = vehicleId;
    this.#session = session;
    this.#onUnauthorized = onUnauthorized;
    this.#vehiclePath = `${session ? '/plataforma' : ''}/vehiculos/${vehicleId}`;
    this.#fetch = fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.#timeoutMs = timeoutMs;
    this.#healthTimeoutMs = healthTimeoutMs;
    this.#databaseHealthTimeoutMs = databaseHealthTimeoutMs;
    this.#simulation = simulation;
    this.setApiKey(operatorApiKey);
  }

  get hasApiKey() {
    return this.#simulation || Boolean(this.#session) || this.#apiKey.length > 0;
  }

  setApiKey(value) {
    if (value === '') {
      this.#apiKey = '';
      return false;
    }
    // Fetch accepts byte strings for header values. Reject control characters before trimming.
    if (this.#simulation || typeof value !== 'string' || /[^\x20-\x7e\xa0-\xff]/.test(value) || !value.trim()) {
      return false;
    }
    this.#apiKey = value.trim();
    return true;
  }

  health({ signal } = {}) {
    return this.#request('/', {
      signal,
      timeoutMs: this.#healthTimeoutMs,
      validate: data => data?.status === 'ok' && typeof data.service === 'string' &&
        ['development', 'production'].includes(data.environment),
    });
  }

  databaseHealth({ signal } = {}) {
    return this.#request('/health/database', {
      signal,
      timeoutMs: this.#databaseHealthTimeoutMs,
      validate: data => data?.status === 'ok' && data.database === 'available',
    });
  }

  getVehicle() {
    return this.#request(this.#vehiclePath, {
      validate: data => isRecord(data) && data.id_vehiculo === this.#vehicleId,
    });
  }

  async getVehicleState({ signal } = {}) {
    const state = await this.#request(`${this.#vehiclePath}/estado`, {
      signal,
      validate: data => data === null || VehicleState.accepts(data, this.#vehicleId),
    });
    return state === null ? null : new VehicleState(state, this.#vehicleId);
  }

  async getMovementHistory({ signal } = {}) {
    const rows = await this.#request(`${this.#vehiclePath}/historial`, {
      signal,
      decode: async response => MovementHistoryEntry.decode(await response.text()),
      validate: Array.isArray,
    });
    try {
      return MovementHistoryEntry.forVehicle(rows, this.#vehicleId);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      throw new ApiError('format', 'La respuesta de la API no coincide con el formato esperado.', 200);
    }
  }

  getCommands({ signal } = {}) {
    return this.#request(`${this.#vehiclePath}/comandos`, { signal, validate: Array.isArray });
  }

  getDispatch({ signal } = {}) {
    return this.#request(`${this.#vehiclePath}/despacho`, {
      signal,
      validate: data => ['inhibido', 'sin_dispositivo', 'disponible_sin_ack', 'disponible_con_ack'].includes(data?.estado) &&
        typeof data.demo_original === 'boolean' && typeof data.demo_original_pendiente === 'boolean',
    });
  }

  getDemos({ signal } = {}) {
    return this.#request(`${this.#vehiclePath}/demos`, { signal, validate: Array.isArray });
  }

  getVoiceHealth({ signal } = {}) {
    return this.#request('/voice/health', {
      signal, timeoutMs: this.#healthTimeoutMs,
      validate: data => data?.status === 'ok' && typeof data.providers?.groq?.configurado === 'boolean' &&
        typeof data.providers.groq.conectividad === 'string',
    });
  }

  async getDemoMovements(id, { signal } = {}) {
    return this.#request(`${this.#demoPath(id)}/movimientos`, {
      signal,
      validate: isOrderedDemoPlan,
    });
  }

  maintainPhysicalControl(permit = null, { signal, timeoutMs = 2400 } = {}) {
    return this.#request(`${this.#vehiclePath}/armado`, {
      method: 'POST', body: { permiso_control: permit }, signal, timeoutMs,
      validate: data => typeof data?.permiso_control === 'string' && /^[A-Za-z0-9_-]{43}$/.test(data.permiso_control),
    });
  }

  releasePhysicalControl(permit) {
    return this.#request(`${this.#vehiclePath}/armado`, {
      method: 'DELETE', body: { permiso_control: permit }, expectedStatus: 204,
      timeoutMs: 2400, decode: () => null, validate: data => data === null,
    });
  }

  async sendCommand(id, physical) {
    if (!isEntityId(id)) throw new ApiError('input', 'El identificador del comando no es válido.');
    return this.#request(`${this.#vehiclePath}/movimientos`, {
      method: 'POST',
      body: { id_comando: id, ...physical },
      validate: data => isRecord(data) && data.resultado === 'ok' &&
        data.id_vehiculo === this.#vehicleId && data.id_comando === id &&
        isName(data.comando) && isCode(data.codigo) && isNullableTimestamp(data.fecha_actualizacion) &&
        typeof data.conectado === 'boolean' && data.origen === 'API',
    });
  }

  async startDemo(id, permit) {
    return this.#request(`${this.#demoPath(id)}/ejecutar`, {
      method: 'POST',
      body: permit ? { permiso_control: permit } : undefined,
      expectedStatus: 202,
      validate: data => this.#matchesDemo(data, id, 'iniciada'),
    });
  }

  async cancelDemo(id) {
    return this.#request(`${this.#demoPath(id)}/cancelar`, {
      method: 'POST',
      validate: data => this.#matchesDemo(data, id, 'cancelada'),
    });
  }

  #demoPath(id) {
    if (!isEntityId(id)) throw new ApiError('input', 'El identificador de la DEMO no es válido.');
    return `${this.#vehiclePath}/demos/${id}`;
  }

  #matchesDemo(data, id, state) {
    return isRecord(data) && data.id_vehiculo === this.#vehicleId &&
      data.id_demo === id && data.estado === state;
  }

  async #request(path, {
    method = 'GET', body, signal, timeoutMs = this.#timeoutMs, expectedStatus = 200, validate,
    decode = response => response.json(),
  }) {
    const headers = { Accept: 'application/json' };
    if (this.#session && path.startsWith('/plataforma/')) headers.Authorization = `Bearer ${this.#session}`;
    if (method === 'POST' && !this.#session) {
      if (!this.hasApiKey) throw new ApiError('auth', 'Falta configurar la clave de operador en assets/js/config.js.');
      if (!this.#simulation) headers['X-API-Key'] = this.#apiKey;
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      abort();
    }, timeoutMs);

    try {
      const response = await this.#fetch(`${this.#baseUrl}${path}`, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
        signal: controller.signal,
      });
      let data;
      try {
        data = await decode(response);
      } catch (error) {
        if (controller.signal.aborted || !(error instanceof SyntaxError)) throw error;
      }
      if (!response.ok) {
        if (response.status === 401 && this.#session) this.#onUnauthorized();
        if (path === '/health/database' && response.status === 503 && data?.detail === BACKEND_DETAILS.databaseUnavailable) {
          throw new ApiError('database', 'El diagnóstico de Amazon RDS no se pudo completar.', response.status);
        }
        if (path.endsWith('/ejecutar') && response.status === 409 && data?.detail === BACKEND_DETAILS.demoConflict) {
          throw new ApiError('demo-conflict', 'La API informó que puede haber otra DEMO en ejecución.', response.status);
        }
        throw new ApiError('http', httpMessages[response.status] ?? 'La API devolvió un error.', response.status);
      }
      if (response.status !== expectedStatus || !validate(data)) {
        throw new ApiError('format', 'La respuesta de la API no coincide con el formato esperado.', response.status);
      }
      return data;
    } catch (error) {
      if (timedOut) throw new ApiError('timeout', 'La solicitud agotó el tiempo de espera.');
      if (signal?.aborted) throw new ApiError('aborted', 'Se interrumpió la espera de la solicitud.');
      if (error instanceof ApiError) throw error;
      throw new ApiError('network', 'No se pudo contactar con la API. Comprueba la conexión y el origen autorizado.');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }
}
