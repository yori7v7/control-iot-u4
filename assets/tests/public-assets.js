const projectRoot = new URL('../../', import.meta.url);
const style = /^assets\/css\/(?:[a-z\d_-]+\/)*[a-z\d_.-]+\.css$/i;
const module = /^assets\/js\/(?:[a-z\d_-]+\/)*[a-z\d_.-]+\.js$/i;
const threeModules = new Map(Object.entries({
  'three.module.js': 'build/three.module.js',
  'three.core.js': 'build/three.core.js',
  'addons/controls/OrbitControls.js': 'examples/jsm/controls/OrbitControls.js',
  'addons/environments/RoomEnvironment.js': 'examples/jsm/environments/RoomEnvironment.js',
  'addons/geometries/RoundedBoxGeometry.js': 'examples/jsm/geometries/RoundedBoxGeometry.js',
  'addons/utils/BufferGeometryUtils.js': 'examples/jsm/utils/BufferGeometryUtils.js',
}));

export function resolvePublicAsset(pathname, basePath) {
  if (!pathname.startsWith(basePath)) return null;
  const path = pathname.slice(basePath.length) || 'index.html';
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
