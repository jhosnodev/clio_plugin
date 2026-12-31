/**
 * Versión del plugin, repetida en manifest.json, package.json y versions.json.
 *
 *   node scripts/version.mjs set 0.2.0     cambia la versión en los tres
 *   node scripts/version.mjs check [tag]   falla si no coinciden (entre sí o con el tag)
 */
import { readFileSync, writeFileSync } from 'node:fs';

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const write = (file, data) => writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const [command, version] = process.argv.slice(2);
const manifest = read('manifest.json');
const pkg = read('package.json');
const versions = read('versions.json');

if (command === 'set') {
  if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) fail('Uso: version.mjs set X.Y.Z');
  write('manifest.json', { ...manifest, version });
  write('package.json', { ...pkg, version });
  // Obsidian usa este archivo para ofrecer una versión compatible a quien no ha actualizado.
  write('versions.json', { ...versions, [version]: manifest.minAppVersion });
  console.log(`Versión ${version}`);
} else if (command === 'check') {
  const expected = version ?? manifest.version;
  if (manifest.version !== expected) fail(`manifest.json: ${manifest.version}, no ${expected}`);
  if (pkg.version !== expected) fail(`package.json: ${pkg.version}, no ${expected}`);
  if (versions[expected] !== manifest.minAppVersion) {
    fail(`versions.json: falta "${expected}": "${manifest.minAppVersion}"`);
  }
  console.log(`Versión ${expected}: correcta`);
} else {
  fail('Uso: version.mjs set X.Y.Z | check [tag]');
}
