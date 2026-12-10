import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { betaVendorPaths, resolvePublicAsset } from '../assets/tests/public-assets.js';

const [stableArg, outputArg, verify] = process.argv.slice(2);
if (!stableArg || !outputArg) throw Error('Uso: build-pages-beta.mjs <fuente estable> <artefacto> [--verify-live]');
const stable = resolve(stableArg);
const output = resolve(outputArg);
const root = fileURLToPath(new URL('../', import.meta.url));
const beta = join(output, 'gemelo-beta');
if ([stable + sep, root].includes(output + sep) || output === stable || output.startsWith(stable + sep)) {
  throw Error('El artefacto debe escribirse en una carpeta separada de las fuentes.');
}
try {
  await mkdir(output);
} catch (error) {
  if (error.code === 'EEXIST') throw Error('La carpeta del artefacto ya existe; usa una ruta nueva.');
  throw error;
}

async function tree(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(join(directory, prefix), { withFileTypes: true })) {
    const name = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.isDirectory()) files.push(...await tree(directory, name));
    else if (entry.isFile()) files.push(name);
  }
  return files;
}

const publicPaths = ['index.html', 'assets/favicon.svg', 'assets/icons.svg', 'assets/css', 'assets/js'];
for (const path of publicPaths) {
  await mkdir(dirname(join(output, path)), { recursive: true });
  await cp(join(stable, path), join(output, path), { recursive: true });
  await mkdir(dirname(join(beta, path)), { recursive: true });
  await cp(join(root, path), join(beta, path), { recursive: true });
}

for (const path of betaVendorPaths) {
  const asset = resolvePublicAsset('/' + path, '/');
  if (!asset) throw Error('Activo de beta no resuelto: ' + basename(path));
  const dest = join(beta, path);
  await mkdir(dirname(dest), { recursive: true });
  await cp(fileURLToPath(asset.url), dest);
}
await cp(join(root, 'assets/vendor/mediapipe/LICENSE'), join(beta, 'assets/vendor/mediapipe/LICENSE'));
await cp(join(root, 'node_modules/three/LICENSE'), join(beta, 'vendor/three/LICENSE'));
const stableHtml = await readFile(join(stable, 'index.html'), 'utf8');
if (stableHtml.includes('id="twin-console-template"')) {
  await cp(join(beta, 'vendor'), join(output, 'vendor'), { recursive: true });
  await cp(join(beta, 'assets/vendor'), join(output, 'assets/vendor'), { recursive: true });
}
const shared = join(beta, 'compartido/v1.0.0');
const sharedPaths = ['twin-embed', 'twin-model', 'twin-wheels', 'twin-mast',
  'twin-geometry', 'twin-motion', 'twin-renderer', 'twin-physical-events'].map(name => 'assets/js/twin/' + name + '.js');
for (const path of [...sharedPaths, 'assets/js/ui/commandLabels.js', 'assets/css/twin-embed.css']) {
  await mkdir(dirname(join(shared, path)), { recursive: true });
  await cp(join(beta, path), join(shared, path));
}
await cp(join(beta, 'vendor/three'), join(shared, 'vendor/three'), { recursive: true });
await writeFile(join(output, '.nojekyll'), '');

const checks = await tree(output);
const stableFiles = checks.filter(path => !path.startsWith('gemelo-beta/') && path !== '.nojekyll');
// The legacy Linux Pages build checks out text as LF. Windows archives may use CRLF.
for (const path of stableFiles) {
  if (/\.(wasm|task)$/i.test(path)) continue;
  const file = join(output, path);
  const original = await readFile(file, 'utf8');
  const normalized = original.replaceAll('\r\n', '\n');
  if (normalized !== original) await writeFile(file, normalized);
}
if (verify === '--verify-live') {
  const base = 'https://yori7v7.github.io/control-iot-u4/';
  for (let i = 0; i < stableFiles.length; i += 8) {
    await Promise.all(stableFiles.slice(i, i + 8).map(async path => {
      const response = await fetch(base + path, { signal: AbortSignal.timeout(15000), redirect: 'error' });
      const published = Buffer.from(await response.arrayBuffer());
      if (!response.ok || !published.equals(await readFile(join(output, path)))) {
        throw Error('La raíz estable difiere de la publicación: ' + path);
      }
    }));
  }
  console.log(`Raíz estable verificada byte a byte: ${stableFiles.length} archivos.`);
}
console.log(`Artefacto listo: ${checks.length} archivos públicos, incluida gemelo-beta/.`);
