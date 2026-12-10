const projectRoot = new URL('../../', import.meta.url);
const style = /^assets\/css\/(?:[a-z\d_-]+\/)*[a-z\d_.-]+\.css$/i;
const module = /^assets\/js\/(?:[a-z\d_-]+\/)*[a-z\d_.-]+\.js$/i;
const visionModules = new Map([
  ['vision_bundle.mjs', 'text/javascript; charset=utf-8'],
  ['wasm/vision_wasm_internal.js', 'text/javascript; charset=utf-8'],
  ['wasm/vision_wasm_nosimd_internal.js', 'text/javascript; charset=utf-8'],
  ['wasm/vision_wasm_internal.wasm', 'application/wasm'],
  ['wasm/vision_wasm_nosimd_internal.wasm', 'application/wasm'],
]);
const threeModules = new Map(Object.entries({
  'three.module.js': 'build/three.module.js',
  'three.core.js': 'build/three.core.js',
  'addons/controls/OrbitControls.js': 'examples/jsm/controls/OrbitControls.js',
  'addons/environments/RoomEnvironment.js': 'examples/jsm/environments/RoomEnvironment.js',
  'addons/geometries/RoundedBoxGeometry.js': 'examples/jsm/geometries/RoundedBoxGeometry.js',
  'addons/utils/BufferGeometryUtils.js': 'examples/jsm/utils/BufferGeometryUtils.js',
}));
export const betaVendorPaths = [
  ...Array.from(threeModules.keys(), name => `vendor/three/${name}`),
  ...Array.from(visionModules.keys(), name => `vendor/mediapipe/${name}`),
  'assets/vendor/mediapipe/hand_landmarker.task',
];

export function resolvePublicAsset(pathname, basePath) {
  if (!pathname.startsWith(basePath)) return null;
  const path = pathname.slice(basePath.length) || 'index.html';
  if (path === 'assets/vendor/mediapipe/hand_landmarker.task') {
    return { url: new URL(path, projectRoot), contentType: 'application/octet-stream' };
  }
  if (path.startsWith('vendor/mediapipe/')) {
    const file = path.slice('vendor/mediapipe/'.length);
    const contentType = visionModules.get(file);
    return contentType ? { url: new URL(`node_modules/@mediapipe/tasks-vision/${file}`, projectRoot), contentType } : null;
  }
  if (path.startsWith('vendor/three/')) {
    const vendorModule = threeModules.get(path.slice('vendor/three/'.length));
    return vendorModule ? {
      url: new URL(`node_modules/three/${vendorModule}`, projectRoot),
      contentType: 'text/javascript; charset=utf-8',
    } : null;
  }
  let contentType;
  if (path === 'gemelo-local.html') return {
    url: new URL('./twin-preview.html', import.meta.url),
    contentType: 'text/html; charset=utf-8',
  };
  if (path === 'index.html') contentType = 'text/html; charset=utf-8';
  else if (path === 'assets/favicon.svg' || path === 'assets/icons.svg') contentType = 'image/svg+xml';
  else if (style.test(path)) contentType = 'text/css; charset=utf-8';
  else if (module.test(path)) contentType = 'text/javascript; charset=utf-8';
  else return null;
  return { url: new URL(path, projectRoot), contentType };
}
