/* eslint-disable no-console */
/**
 * Release gate for the native keyring binding. electron-builder can package the JS wrapper
 * without a transitive optional native dependency; require the platform file in unpacked form.
 */
import { lstatSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const targets = {
  'win32-x64': ['keyring-win32-x64-msvc', 'keyring.win32-x64-msvc.node'],
  'darwin-arm64': ['keyring-darwin-arm64', 'keyring.darwin-arm64.node'],
  'darwin-x64': ['keyring-darwin-x64', 'keyring.darwin-x64.node'],
  'linux-x64': ['keyring-linux-x64-gnu', 'keyring.linux-x64-gnu.node'],
};

export function keyringBindingFor(platform = process.platform, arch = process.arch) {
  const target = targets[`${platform}-${arch}`];
  if (!target) throw new Error(`unsupported packaged keyring target: ${platform}-${arch}`);
  return { packageName: `@napi-rs/${target[0]}`, filename: target[1] };
}

export function verifyPackagedKeyring(start, platform = process.platform, arch = process.arch) {
  const binding = keyringBindingFor(platform, arch);
  const payloads = packagedPayloads(resolve(start));
  if (payloads.length === 0) {
    throw new Error(`no app.asar.unpacked found under packaged output: ${resolve(start)}`);
  }
  for (const payload of payloads) {
    const relative = `${binding.packageName.replace('@napi-rs/', '')}/${binding.filename}`;
    if (!hasRealPackagedPayload(payload, relative)) {
      throw new Error(`native credential binding is missing or symlinked: ${relative} in ${payload}`);
    }
  }
  return payloads;
}

function packagedPayloads(start) {
  return findRealDirectories(start, (path) => basename(path) === 'app.asar.unpacked');
}

function findRealDirectories(start, matches) {
  if (!isDirectory(start)) return [];
  const found = [];
  const pending = [start];
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current) continue;
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const child = join(current, entry.name);
      if (matches(child)) found.push(child);
      else pending.push(child);
    }
  }
  return found;
}

function hasRealPackagedPayload(payload, relative) {
  const parts = ['node_modules', '@napi-rs', ...relative.split('/')];
  let current = payload;
  for (let index = 0; index < parts.length; index += 1) {
    current = join(current, parts[index]);
    const final = index === parts.length - 1;
    if (final ? !isFile(current) : !isDirectory(current)) return false;
  }
  return true;
}

function isDirectory(path) {
  try {
    const stat = lstatSync(path);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

function isFile(path) {
  try {
    const stat = lstatSync(path);
    return stat.isFile() && !stat.isSymbolicLink() && stat.size > 0;
  } catch {
    return false;
  }
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const [mode, input = 'release'] = process.argv.slice(2);
  if (mode !== '--app') {
    console.error('usage: node scripts/verify-packaged-keyring.mjs --app <output>');
    process.exit(1);
  }
  try {
    const payloads = verifyPackagedKeyring(input);
    const binding = keyringBindingFor();
    console.log(`Packaged credential binding verified: ${binding.packageName} (${payloads.length} app)`);
  } catch (error) {
    console.error(`::error::${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
