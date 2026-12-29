// Installs only the named packages, at the versions and checksums of package-lock.json, for a CI job that needs a few
// of them: node scripts/install-only.mjs typescript postcss
// The normal `npm ci` installs about 1,300 packages and takes about two minutes on the CI server.
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function partialLock(lock, names, manifest) {
  // As `npm ci`: package.json and the lock file must ask for the same version.
  for (const name of names) for (const kind of ['dependencies', 'devDependencies']) {
    if (manifest?.[kind]?.[name] !== lock.packages['']?.[kind]?.[name]) throw new Error(`${name}: package.json and package-lock.json do not agree`);
  }
  const packages = {}, versions = {}, todo = [...names];
  for (const name of todo) {
    const key = `node_modules/${name}`, entry = lock.packages[key];
    if (!entry?.integrity) throw new Error(`${name} is not in package-lock.json with a checksum`);
    versions[name] = entry.version;
    if (packages[key]) continue;
    packages[key] = entry;
    for (const inner of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies })) {
      // A second copy inside the package has another version; the plain layout below would hide that.
      if (lock.packages[`${key}/node_modules/${inner}`]) throw new Error(`${name} has its own copy of ${inner}: use npm ci`);
      todo.push(inner);
    }
  }
  const root = { name: 'install-only', version: '0.0.0', dependencies: versions };
  return { manifest: root, lock: { ...root, lockfileVersion: lock.lockfileVersion, requires: true, packages: { '': root, ...packages } } };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const json = async file => JSON.parse(await readFile(file, 'utf8'));
  const { manifest, lock } = partialLock(await json('package-lock.json'), process.argv.slice(2), await json('package.json'));
  const dir = await mkdtemp(path.resolve('.install-only-'));
  try {
    await writeFile(path.join(dir, 'package.json'), JSON.stringify(manifest));
    await writeFile(path.join(dir, 'package-lock.json'), JSON.stringify(lock));
    execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit' });
    await rm('node_modules', { recursive: true, force: true });
    await rename(path.join(dir, 'node_modules'), 'node_modules');
  } finally { await rm(dir, { recursive: true, force: true }); }
}
