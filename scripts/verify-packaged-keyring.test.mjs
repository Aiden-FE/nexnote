import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { keyringBindingFor, verifyPackagedKeyring } from './verify-packaged-keyring.mjs';

test('maps each shipped release platform to its native keyring package', () => {
  assert.deepEqual(keyringBindingFor('win32', 'x64'), {
    packageName: '@napi-rs/keyring-win32-x64-msvc',
    filename: 'keyring.win32-x64-msvc.node',
  });
  assert.equal(keyringBindingFor('darwin', 'arm64').filename, 'keyring.darwin-arm64.node');
  assert.equal(keyringBindingFor('darwin', 'x64').filename, 'keyring.darwin-x64.node');
  assert.equal(keyringBindingFor('linux', 'x64').filename, 'keyring.linux-x64-gnu.node');
  assert.throws(() => keyringBindingFor('win32', 'arm64'), /unsupported packaged keyring target/);
});

test('rejects a packaged app that has only the JavaScript keyring wrapper', () => {
  const root = mkdtempSync(join(tmpdir(), 'nexnote-keyring-gate-'));
  try {
    mkdirSync(join(root, 'resources', 'app.asar.unpacked', 'node_modules', '@napi-rs', 'keyring'), {
      recursive: true,
    });
    assert.throws(() => verifyPackagedKeyring(root, 'win32', 'x64'), /native credential binding is missing/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('accepts an unpacked non-empty native keyring binding for the current target', () => {
  const root = mkdtempSync(join(tmpdir(), 'nexnote-keyring-gate-'));
  try {
    const binding = keyringBindingFor('win32', 'x64');
    const directory = join(
      root,
      'resources',
      'app.asar.unpacked',
      'node_modules',
      ...binding.packageName.split('/'),
    );
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, binding.filename), 'native-binary-fixture');
    assert.equal(verifyPackagedKeyring(root, 'win32', 'x64').length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
