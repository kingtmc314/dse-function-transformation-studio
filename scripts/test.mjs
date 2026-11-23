import { createRequire } from 'node:module';
import { readdir, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
// Use the existing Vite toolchain's compiler rather than adding a runtime dependency.
const viteRequire = createRequire(require.resolve('vite'));
const { build } = await import(viteRequire.resolve('esbuild'));
const directory = path.join(root, '.test-build');
await mkdir(directory, { recursive: true });
const files = (await readdir(path.join(root, 'tests'))).filter((name) => name.endsWith('.test.ts')).sort();
if (files.length === 0) throw new Error('No tests found');
const outputs = [];
for (const name of files) {
  const outfile = path.join(directory, name.replace(/\.ts$/, '.mjs'));
  await build({ entryPoints: [path.join(root, 'tests', name)], outfile, bundle: true, packages: 'external', platform: 'node', format: 'esm', target: 'node22', logLevel: 'warning' });
  outputs.push(outfile);
}
const result = spawnSync(process.execPath, ['--test', ...outputs], { cwd: root, stdio: 'inherit' });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
