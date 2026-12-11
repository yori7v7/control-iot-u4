import { isTwinDirection, TWIN_COMMANDS, TWIN_MOTION_LIMITS } from './twin-motion.js';

export function createTwinArbiter({ motion, onChange, onCommand = () => {}, real = () => null, inputEnabled = () => true }) {
  let current;
  let epoch = 0;
  let blocked = false;
  let program = false;
  let heldMotion = false;

  function publish(state) {
    if (program && state.state !== 'programa') program = false;
    if (heldMotion && state.state !== 'movimiento') {
      heldMotion = false;
      if (state.state === 'vencido') onCommand(0, current?.mode);
    }
    onChange(state);
    return state;
  }

  function stop({ reset = true, record = true, rearm = true, remote = true, forceRemote = false } = {}) {
    epoch += 1;
    program = false;
    heldMotion = false;
    if (rearm && current) current.heldDirection = null;
    if (reset) current?.adapter?.reset?.();
    const transport = real();
    if (transport && remote) transport.stop({ force: forceRemote });
    else {
      motion.dispatch(0);
      if (!transport && record) onCommand(0, current?.mode);
    }
    return publish(motion.snapshot());
  }

  function release({ remote = true } = {}) {
    const previous = current;
    current = undefined;
    if (previous) {
      stop({ reset: false, record: motion.snapshot().pending, remote });
      previous.scope.abort();
    }
  }

  function select(mode, activate) {
    if (current?.mode === mode) return;
    release();
    const scope = new AbortController();
    const source = { mode, scope, adapter: null, heldDirection: null };
    current = source;
    const alive = () => current === source && !scope.signal.aborted;
    function submit(held, code, { ticket = epoch, durationMs, rearm = true } = {}) {
      if (!alive() || !inputEnabled() || ticket !== epoch || !Number.isInteger(code) || !Object.hasOwn(TWIN_COMMANDS, code)) return false;
      if (held && (!isTwinDirection(code) || source.heldDirection === code)) return false;
      if (code === 0) {
        const state = motion.snapshot();
        const alreadyStopped = state.lastCode === 0 || state.lastCode === null || state.state === 'vencido';
        if (real() || rearm || state.pending || !alreadyStopped) stop({ reset: false, rearm });
        return true;
      }
      if (blocked || program || (code === 128 && motion.snapshot().horn)) return false;
      const transport = real();
      if (transport) {
        const duration = held ? TWIN_MOTION_LIMITS.maxDurationMs : durationMs;
        if (!transport.send(code, duration, mode)) return false;
        if (held) source.heldDirection = code;
        return true;
      }
      if (code === 64 && motion.advance().state === 'demostracion') return false;
      const state = motion.dispatch(code, { durationMs: held ? TWIN_MOTION_LIMITS.maxDurationMs : durationMs });
      if (isTwinDirection(code) || code === 64) heldMotion = held;
      if (held) source.heldDirection = code;
      onCommand(code, mode);
      publish(state);
      return true;
    }

    source.adapter = activate({
      signal: scope.signal,
      alive,
      enabled: inputEnabled,
      stopping: () => real()?.stopping?.() === true,
      neutralize: () => { if (alive() && inputEnabled()) stop({ reset: false, record: false }); },
      ticket: () => epoch,
      send: (code, options) => submit(false, code, options),
      holdDirection: code => submit(true, code),
    });
  }

  function setBlocked(value) {
    if (blocked === value) return;
    blocked = value;
    if (value) stop();
  }

  function play(steps) {
    if (blocked || program || !current || real()) return false;
    stop({ record: motion.snapshot().pending });
    const state = motion.playProgram(steps);
    program = true;
    onCommand(null, 'programa');
    publish(state);
    return true;
  }

  return { select, release, stop, play, setBlocked,
    microphonePending: () => current?.mode === 'voice' && current.adapter?.microphonePending?.() === true,
    tick(timestamp) {
      const watching = Boolean(current?.adapter?.watch?.(timestamp));
      return { state: publish(motion.advance(timestamp)), watching };
    },
    busy: () => program || blocked };
}
