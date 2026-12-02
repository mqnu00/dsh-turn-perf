import { readFileSync, existsSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const requiredExports = ['.', './client', './lib/fold.js', './cordis.patch.yml', './package.json'];
for (const key of requiredExports) {
	if (!(key in manifest.exports)) throw new Error(`missing export: ${key}`);
}
for (const path of Object.values(manifest.exports)) {
	if (typeof path !== 'string' || path.includes('*')) continue;
	if (!existsSync(new URL(`../${path}`, import.meta.url))) {
		throw new Error(`export target missing: ${path}`);
	}
}
if (manifest.dsh?.bundle?.patch !== './cordis.patch.yml') throw new Error('bundle patch not declared');
if (manifest.dsh?.client?.platform !== 'web') throw new Error('client platform must be web');
const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
if (!patch.includes(`name: '${manifest.name}'`)) throw new Error('patch row does not match package name');
console.log('manifest ok');
