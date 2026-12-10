export function createTwinHorn(signal) {
  const Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  let context;
  let playing;

  function enable(event) {
    if (!event.isTrusted || !Audio || signal.aborted) return;
    try {
      context ??= new Audio();
      if (context.state === 'suspended') void context.resume().catch(() => {});
    } catch { /* The visual pulse remains available if audio is blocked. */ }
  }

  function stop() {
    if (playing) {
      playing.stop();
      playing = undefined;
    }
  }

  function play(durationMs) {
    if (!context || context.state === 'closed' || playing || durationMs <= 0) return;
    const tone = context.createOscillator();
    const volume = context.createGain();
    const start = context.currentTime;
    const end = start + durationMs / 1000;
    tone.type = 'triangle';
    tone.frequency.value = 440;
    volume.gain.setValueAtTime(0.1, start);
    volume.gain.setTargetAtTime(0, Math.max(start, end - 0.035), 0.008);
    tone.connect(volume).connect(context.destination);
    tone.onended = () => {
      tone.disconnect();
      volume.disconnect();
      if (playing === tone) playing = undefined;
    };
    playing = tone;
    tone.start(start);
    tone.stop(end);
  }

  signal.addEventListener('abort', () => {
    stop();
    if (context) void context.close().catch(() => {});
  }, { once: true });

  return { enable, play, stop };
}
