import { complete, CONNECTIONS } from './source/gestures/gesture-engine.js';

// Same contain projection as the stable 5.1 video overlay.
export function videoProjection(width, height, videoWidth, videoHeight, flip) {
  const fit = Math.min(width / videoWidth, height / videoHeight);
  const w = videoWidth * fit;
  const h = videoHeight * fit;
  return ({ x, y }) => [(width - w) / 2 + w * (flip ? 1 - x : x), (height - h) / 2 + h * y];
}

export function createHandOverlay(canvas, video) {
  const context = canvas.getContext('2d');
  let last;

  function draw() {
    const { clientWidth: width, clientHeight: height } = canvas;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const pixels = [Math.round(width * ratio), Math.round(height * ratio)];
    if (canvas.width !== pixels[0]) canvas.width = pixels[0];
    if (canvas.height !== pixels[1]) canvas.height = pixels[1];
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    if (!last || !width || !video.videoWidth || !video.videoHeight) return;
    const { detections, flip, references } = last;
    const project = videoProjection(width, height, video.videoWidth, video.videoHeight, flip);
    let count = 0;
    for (const { hand, side } of detections) {
      if (!complete(hand.landmarks)) continue;
      count += 21;
      const color = side === 'Left' ? '#79e7d5' : side === 'Right' ? '#ff92ab' : '#eee1ea';
      const points = hand.landmarks.map(project);
      context.beginPath();
      context.lineWidth = 1.6;
      context.strokeStyle = color;
      for (const [a, b] of CONNECTIONS) { context.moveTo(...points[a]); context.lineTo(...points[b]); }
      context.stroke();
      context.fillStyle = color;
      for (const [x, y] of points) {
        context.beginPath();
        context.arc(x, y, 2.5, 0, 2 * Math.PI);
        context.fill();
      }
      if (side === 'Right') {
        const start = points[5];
        const end = points[8];
        const dx = end[0] - start[0], dy = end[1] - start[1];
        const angle = Math.atan2(dy, dx);
        context.beginPath();
        context.strokeStyle = '#fff2a5';
        context.lineWidth = 2.4;
        context.moveTo(...start);
        context.lineTo(...end);
        for (const offset of [-.55, .55]) {
          context.moveTo(...end);
          context.lineTo(end[0] - 7 * Math.cos(angle + offset), end[1] - 7 * Math.sin(angle + offset));
        }
        context.stroke();
        if (references) {
          context.beginPath();
          context.strokeStyle = '#ffe7ee';
          context.setLineDash([3, 4]);
          for (const raw of [references.rawUp, references.rawRight]) {
            const radians = raw * Math.PI / 180;
            context.moveTo(...start);
            context.lineTo(start[0] + (flip ? -1 : 1) * 24 * Math.sin(radians), start[1] - 24 * Math.cos(radians));
          }
          context.stroke();
          context.setLineDash([]);
        }
      }
      context.fillStyle = color;
      context.font = 'bold 11px system-ui';
      const title = side === 'Right' ? 'Derecha' : side === 'Left' ? 'Izquierda' : 'Lateralidad dudosa';
      const [x, y] = points[0];
      const labelX = Math.max(2, Math.min(x + 4, width - context.measureText(title).width - 4));
      const labelY = Math.max(13, Math.min(y, height - 4));
      context.strokeStyle = '#160d15';
      context.lineWidth = 3;
      context.strokeText(title, labelX, labelY);
      context.fillText(title, labelX, labelY);
    }
    canvas.dataset.landmarks = String(count);
  }
  const resize = new ResizeObserver(draw);
  resize.observe(canvas);
  return {
    frame(detections, flip, references) { last = { detections, flip, references }; draw(); },
    setFlip(flip) { if (last) { last.flip = flip; draw(); } },
    clear() { last = undefined; canvas.dataset.landmarks = '0'; draw(); },
    dispose() { resize.disconnect(); },
  };
}
