// Run with node scripts/sync-myhat.mjs "D:\Projects\MyHat\Build"
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';

const source = process.argv[2];
if (!source) throw new Error('Pass the Unity WebGL export folder containing index.html');
const site = fileURLToPath(new URL('../static/myhat/', import.meta.url));
const assets = join(source, 'StreamingAssets');
const read = path => readFileSync(path, 'utf8');
const catalog = readFileSync(join(assets, 'aa/catalog.bin'));
const revision = read(join(assets, 'aa/catalog.hash')).trim();
if (!/^[0-9a-f]{32}$/i.test(revision)) throw new Error('Invalid Unity catalog revision');
const bundleSuffix = /[a-f0-9]{32}\.bundle/g;
const bundles = new Set(catalog.toString('latin1').match(bundleSuffix));
if (!bundles.size) throw new Error('No Unity bundles in catalog');
for (const name of readdirSync(join(assets, 'aa/WebGL'))) {
  if (catalog.includes(name)) bundles.delete(name.match(bundleSuffix)?.[0]);
}
if (bundles.size) throw new Error('Missing bundles: ' + [...bundles].join(', '));

// Keep the site wrapper and its responsive layout. Check for changes to Unity's
// welcome screen and player logic before applying an automatic resource update.
const page = join(site, 'index.html');
let html = read(page);
const player = text => text.slice(text.indexOf('<dialog')).replaceAll('\r\n', '\n')
  .replace(/"Build\/[^"]+"/g, '"BUILD"')
  .replace(/streamingAssetsUrl: "[^"]+"/, 'streamingAssetsUrl: "ASSETS"');
if (player(html) !== player(read(join(source, 'index.html'))))
  throw new Error('Unity player template changed. Merge the new player logic first.');

// Static hosting does not supply Content-Encoding for Unity's .br files.
const outputs = new Map();
for (const name of ['Build.data', 'Build.framework.js', 'Build.wasm', 'Build.loader.js']) {
  const path = 'Build/' + name;
  const file = join(source, path);
  const bytes = name === 'Build.loader.js' ? readFileSync(file) : brotliDecompressSync(readFileSync(file + '.br'));
  if (name === 'Build.wasm' && !WebAssembly.validate(bytes)) throw new Error('Invalid WebAssembly');
  const version = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  const url = html.match(/"Build\/[^"]+"/g)?.find(s => s === '"' + path + '"' || s.startsWith('"' + path + '?'));
  if (!url) throw new Error('Missing player reference to ' + path);
  html = html.replace(url, '"' + path + '?v=' + version + '"');
  outputs.set(path, bytes);
}

// Unity appends subpaths to this URL, so version the directory, not its query.
// Preserve older catalogs for pages still using a cached copy of index.html.
const root = 'StreamingAssets/' + revision;
html = html.replace(/streamingAssetsUrl: "[^"]+"/, 'streamingAssetsUrl: "' + root + '"');
for (const item of readdirSync(assets, { recursive: true, withFileTypes: true })) {
  if (!item.isFile()) continue;
  // Incremental Unity exports can retain WebGL bundles from older catalogs.
  if (item.name.endsWith('.bundle') && relative(assets, item.parentPath) === join('aa', 'WebGL')
      && !catalog.includes(item.name)) continue;
  const path = join(item.parentPath, item.name);
  outputs.set(join(root, relative(assets, path)), readFileSync(path));
}
for (const [name, data] of outputs) {
  const path = join(site, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}
writeFileSync(page, html);
console.log('Synced', outputs.size, 'files. Unity assets:', root);
