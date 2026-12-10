// Keep the production sensor and motion clocks while avoiding GPU contention in sensor timing tests.
export async function useSensorFrameLoop(page) {
  await page.route('**/assets/js/twin/twin-renderer.js', route => route.fulfill({
    contentType: 'text/javascript',
    body: `export function createTwinRenderer(host, model, { onFrame }) {
      const canvas = document.createElement('canvas');
      host.append(canvas);
      let pending = null;
      function invalidate() {
        if (pending !== null) return;
        pending = requestAnimationFrame(now => {
          pending = null;
          if (onFrame(now)) invalidate();
        });
      }
      return { invalidate, dispose: () => { cancelAnimationFrame(pending); canvas.remove(); } };
    }`,
  }));
}
