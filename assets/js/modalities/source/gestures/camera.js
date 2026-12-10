export class Camera {
  constructor(video, devices = globalThis.navigator?.mediaDevices) {
    Object.assign(this, { video, devices });
    this.generation = 0;
  }

  async start(onEnded = () => {}) {
    this.stop();
    if (!this.devices?.getUserMedia) throw new Error('Cámara requiere HTTPS o localhost.');
    const generation = this.generation;
    let stream;
    try {
      stream = await this.devices.getUserMedia({ video: true, audio: false });
      if (generation !== this.generation) { stream.getTracks().forEach(track => track.stop()); return false; }
      this.stream = stream;
      this.cancel = new AbortController();
      const signal = this.cancel.signal;
      stream.getVideoTracks().forEach(track => track.addEventListener('ended', onEnded, { once: true, signal }));
      this.video.srcObject = stream;
      if (!this.video.videoWidth) await new Promise((resolve, reject) => {
        const clean = () => { clearTimeout(timer); listeners.abort(); };
        const listeners = new AbortController();
        const timer = setTimeout(() => { clean(); reject(new Error('La cámara no entregó metadatos.')); }, 7000);
        signal.addEventListener('abort', () => { clean(); resolve(); }, { once: true, signal: listeners.signal });
        this.video.addEventListener('loadedmetadata', () => { clean(); resolve(); }, { once: true, signal: listeners.signal });
      });
      if (generation !== this.generation) return false;
      await this.video.play();
      return generation === this.generation;
    } catch (error) {
      if (generation !== this.generation) return false;
      this.stop();
      throw error;
    }
  }

  stop() {
    this.generation++;
    this.cancel?.abort();
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    this.video.pause();
    this.video.srcObject = null;
  }
}
