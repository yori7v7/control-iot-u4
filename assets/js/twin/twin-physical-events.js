import { isTwinDirection, TWIN_COMMANDS, TWIN_ORIGINAL_ESTIMATE_MS, TWIN_ORIGINAL_PULSE_MS } from './twin-motion.js';

export const isPhysicalMovement = event => event.fisico === true &&
  ['movimiento', 'demo_movimiento'].includes(event.tipo_evento);
export const isPhysicalEvidence = event => ['despachado', 'ack_dispositivo'].includes(event.tipo_evento);

// The server authenticates the ESP8266 ACK. Its timestamp orders applications
// across listeners, even if one listener did not receive the registered order.
export function createTwinPhysicalEvents({ apply, confirm = () => {}, now = Date.now }) {
  const pending = new Map();
  const applied = new Map();
  let lastTime = -Infinity;
  let lastId = '';

  function reset() {
    pending.clear();
  }

  function accept(event, time, ticket) {
    if (!Number.isFinite(time) || !Object.hasOwn(TWIN_COMMANDS, event.codigo)) return;
    const movement = isPhysicalMovement(event);
    const id = movement ? event.id_evento : event.id_movimiento;
    if (typeof id !== 'string' || !id) return;
    const prior = applied.get(id);
    if (prior) {
      if (movement && ticket && prior.code === event.codigo) confirm(ticket, prior.time);
      return;
    }
    const receipt = pending.get(id) ?? {};
    if (movement) {
      receipt.registered = event;
      receipt.ticket = ticket;
    } else if (event.tipo_evento === 'despachado') receipt.sent = event;
    else if (event.tipo_evento === 'ack_dispositivo') receipt.ack = { event, time };
    else return;
    pending.set(id, receipt);
    if (pending.size > 64) pending.delete(pending.keys().next().value);

    const source = receipt.registered ?? receipt.sent;
    const ack = receipt.ack;
    if (!source || !ack || source.codigo !== ack.event.codigo ||
        (receipt.sent && receipt.sent.codigo !== ack.event.codigo)) return;
    pending.delete(id);
    if (ack.time < lastTime || (ack.time === lastTime && id <= lastId)) return;
    const duration = ack.event.duracion_ms;
    if (!Number.isInteger(duration) || duration < 0 || duration > 12000) return;
    if (source.codigo === 64 && (duration !== TWIN_ORIGINAL_PULSE_MS ||
        now() - ack.time >= TWIN_ORIGINAL_ESTIMATE_MS)) return;
    lastTime = ack.time;
    lastId = id;
    applied.set(id, { code: source.codigo, time: ack.time });
    if (applied.size > 128) applied.delete(applied.values().next().value);
    const remainingMs = isTwinDirection(source.codigo)
      ? Math.max(0, Math.floor(duration - Math.max(0, now() - ack.time))) : duration;
    apply({
      movement: { ...source, tipo_evento: receipt.registered?.tipo_evento ?? 'movimiento',
        fisico: true, timestamp: ack.event.timestamp, duracion_ms: duration },
      id, remainingMs, demoAgeMs: source.codigo === 64 ? Math.max(0, now() - ack.time) : undefined,
    });
    if (receipt.ticket) confirm(receipt.ticket, ack.time);
  }

  return { accept, reset, confirmedAt: () => lastTime, newerThan: time => lastTime > time };
}
