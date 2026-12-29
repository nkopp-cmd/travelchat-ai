import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { partialLock } from './install-only.mjs';

const entry = (version, dependencies) => ({ version, resolved: `https://r/${version}`, integrity: `sha512-${version}`, ...(dependencies && { dependencies }) });

test('takes the named packages and what they need, unchanged, and nothing else', () => {
  const packages = { '': {}, 'node_modules/a': entry('1.0.0', { b: '^2' }), 'node_modules/b': entry('2.1.0', { a: '^1' }), 'node_modules/c': entry('3.0.0') };
  const { manifest, lock } = partialLock({ lockfileVersion: 3, packages }, ['a']);
  assert.deepEqual(manifest.dependencies, { a: '1.0.0', b: '2.1.0' });
  assert.deepEqual(Object.keys(lock.packages), ['', 'node_modules/a', 'node_modules/b']);
  assert.equal(lock.packages['node_modules/b'], packages['node_modules/b']);
});

test('stops for an unknown package, a package without a checksum and a second copy', () => {
  assert.throws(() => partialLock({ packages: {} }, ['a']), /not in package-lock/);
  assert.throws(() => partialLock({ packages: { 'node_modules/a': { version: '1.0.0' } } }, ['a']), /checksum/);
  const packages = { 'node_modules/a': entry('1.0.0', { b: '^1' }), 'node_modules/b': entry('2.0.0'), 'node_modules/a/node_modules/b': entry('1.0.0') };
  assert.throws(() => partialLock({ packages }, ['a']), /own copy of b/);
});

test('stops when package.json asks for another version than the lock file', () => {
  const packages = { '': { devDependencies: { a: '^1' } }, 'node_modules/a': entry('1.0.0') };
  assert.doesNotThrow(() => partialLock({ packages }, ['a'], { devDependencies: { a: '^1' } }));
  assert.throws(() => partialLock({ packages }, ['a'], { devDependencies: { a: '^2' } }), /do not agree/);
});

test('the packages of the border check are in the real lock file', async () => {
  const [lock, manifest] = await Promise.all(['../package-lock.json', '../package.json'].map(async file => JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8'))));
  assert.ok(Object.keys(partialLock(lock, ['typescript', 'postcss'], manifest).lock.packages).length < 12);
});
