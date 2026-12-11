import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const base = '4561b8aee97587b4eb77c17bb09692e6f1ca861f';
const here = dirname(fileURLToPath(import.meta.url));
const output = resolve(here, '../../.cache/phase-e');
const backend = resolve(process.argv[2] || join(output, 'backend'));
const git = (...args) => execFileSync('git', ['-C', backend, ...args], { encoding: 'utf8' });
git('merge-base', '--is-ancestor', base, 'HEAD');
const staged = join(output, 'ec2');
const app = ['auth.py', 'demos.py', 'operations.py', 'sockets.py', 'physical_e.py']
  .map(name => 'app/platform43/' + name);
const sketch = 'firmware/Excavadora_IoT_AWS/';
const firmware = ['Excavadora_IoT_AWS.ino', 'PhaseEControl.h'].map(name => sketch + name);
const test = 'tests/test_phase_e.py';
const sha = text => createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex');
const manifest = { base, files: [] };
const originalBefore = {
  'app/platform43/operations.py': 'ea66bf659e93c73c76209d6013d44a1ea8e19be9dfcb2b04a59fc25aaddc405a',
  'app/platform43/sockets.py': '4bdf34aca22f3522cdcd87e9486df99ab4c013d2823029c02783827b975f3ceb',
  'app/platform43/physical_e.py': '9f965a078d24b8d18066619226a16e4a56c6d2857b90d969ad996aeb492d577d',
};
const final = join(output, 'final-ec2');
const supervised = join(output, 'supervised-ec2');
for (const path of app) {
  const previous = path.endsWith('/physical_e.py') ? null : sha(git('show', base + ':' + path));
  const next = await readFile(join(backend, path), 'utf8');
  const destination = join(staged, 'payload', path);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, next);
  manifest.files.push({ path, before: previous, after: sha(next) });
}
await cp(join(here, 'Apply-PhaseE.ps1'), join(staged, 'Apply-PhaseE.ps1'));
await writeFile(join(staged, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
const original = manifest.files.filter(item => Object.hasOwn(originalBefore, item.path))
  .map(item => ({ ...item, before: originalBefore[item.path] }));
await mkdir(final, { recursive: true });
await writeFile(join(final, 'original.json'), JSON.stringify(original, null, 2) + '\n');
const supervisedFiles = original.filter(item => !item.path.endsWith('/operations.py')).map(item => ({
  ...item, before: sha(git('show', '65af7bc:' + item.path)),
}));
await mkdir(supervised, { recursive: true });
await writeFile(join(supervised, 'original.json'), JSON.stringify(supervisedFiles, null, 2) + '\n');
for (const [directory, files] of [[final, original], [supervised, supervisedFiles]]) {
  for (const { path } of files) {
    const destination = join(directory, 'payload', path);
    await mkdir(dirname(destination), { recursive: true });
    await cp(join(staged, 'payload', path), destination);
  }
  for (const script of ['Apply-PhaseE.ps1', 'Set-BenchDispatch.ps1']) {
    await cp(join(here, script), join(directory, script));
  }
}
for (const path of firmware) {
  const destination = join(output, path);
  await mkdir(dirname(destination), { recursive: true });
  await cp(join(backend, path), destination);
}
const paths = [...app, ...firmware, test];
git('add', '--', ...paths);
await writeFile(join(here, 'release.patch'), git('diff', '--cached', '--binary', base, '--', ...paths));
console.log('Paquete EC2 y sketch preparados sin credenciales.');
