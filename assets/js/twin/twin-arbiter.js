import { TWIN_COMMANDS } from './twin-motion.js';

export function createTwinArbiter({ motion, onChange, onCommand = () => {} }) {
  let current;
  let epoch = 0;
  let blocked = false;
  let program = false;

  function publish(state) {
    if (program && state.state !== 'programa') program = false;
    onChange(state);
    return state;
  }

  function stop({ reset = true, record = true } = {}) {
    epoch += 1;
    program = false;
    const state = motion.dispatch(0);
    if (reset) current?.adapter?.reset?.();
    if (record) onCommand(0, current?.mode);
    return publish(state);
  }

  function release() {
    const previous = current;
    current = undefined;
    if (previous) {
      stop({ reset: false, record: motion.snapshot().pending });
      previous.scope.abort();
    }
  }

  function select(mode, activate) {
    if (current?.mode === mode) return;
    release();
    const scope = new AbortController();
    const source = { mode, scope, adapter: null };
    current = source;
    const alive = () => current === source && !scope.signal.aborted;
    source.adapter = activate({
      signal: scope.signal,
      alive,
      ticket: () => epoch,
      send(code, { ticket = epoch, durationMs } = {}) {
        if (!alive() || ticket !== epoch || !Number.isInteger(code) || !Object.hasOwn(TWIN_COMMANDS, code)) return false;
        if (code === 0) {
          stop({ reset: false });
          return true;
        }
        if (blocked || program) return false;
        const state = motion.dispatch(code, { durationMs });
        onCommand(code, mode);
        publish(state);
        return true;
      },
    });
  }

  function setBlocked(value) {
    if (blocked === value) return;
    blocked = value;
    if (value) stop();
  }

  function play(steps) {
    if (blocked || program || !current) return false;
    stop({ record: motion.snapshot().pending });
    const state = motion.playProgram(steps);
    program = true;
    onCommand(null, 'programa');
    publish(state);
    return true;
  }

  return { select, release, stop, play, setBlocked,
    tick(timestamp) {
      const watching = Boolean(current?.adapter?.watch?.(timestamp));
      return { state: publish(motion.advance(timestamp)), watching };
    },
    busy: () => program || blocked };
}
