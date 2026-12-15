import { URL } from 'node:url';
import { Buffer } from 'node:buffer';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import process from 'node:process';
import ts from 'typescript';

// Run the application modules in an independent process with no test teardown.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND' || !specifier.startsWith('.')) throw error;
      return nextResolve(specifier + '.ts', context);
    }
  },
  load(url, context, nextLoad) {
    if (!url.endsWith('.ts')) return nextLoad(url, context);
    const source = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    return { format: 'module', source, shortCircuit: true };
  },
});
const { VaultCoordinator } = await import('../../src/sync/coordinator.ts');
const { WriteGate } = await import('../../src/sync/write-gate.ts');
const root = process.argv[2];
if (process.argv[3] === 'save-gap') {
  const queue = new VaultCoordinator({ stateDir: join(dirname(root), 'profile') });
  await queue.run(root, 'save', async (tx) => {
    tx.assertHeld();
    process.exit(85);
  });
}
if (['merge', 'rebase'].includes(process.argv[3])) {
  const { SyncEngine } = await import('../../src/git/sync-engine.ts');
  const { GitAdapter } = await import('../../src/git/git-adapter.ts');
  const { GitSyncDoctor } = await import('../../src/git/git-sync-doctor.ts');
  const run = GitAdapter.prototype.integrate;
  GitAdapter.prototype.integrate = async function (...args) {
    try {
      await run.apply(this, args);
    } catch {
      process.exit(81);
    }
  };
  const engine = new SyncEngine({
    useSystemGit: true,
    coordinator: new VaultCoordinator({ stateDir: join(dirname(root), 'profile') }),
  });
  engine.setRoot(root);
  const doctor = new GitSyncDoctor({ git: engine, getRoot: () => root });
  const approval = await doctor.prepare('integrate-' + process.argv[3]);
  await doctor.execute(approval.ticket);
  process.exit(1);
}
if (
  [
    'commit-before-index',
    'commit-after-index',
    'backup',
    'after-rules',
    'before-index',
    'after-index',
    'push',
    'migrate',
    'migrate-after',
    'fetch',
    'ff-before',
    'ff-after',
  ].includes(process.argv[3])
) {
  const { SyncEngine } = await import('../../src/git/sync-engine.ts');
  const { GitAdapter } = await import('../../src/git/git-adapter.ts');
  const phase = process.argv[3];
  const { promises } = await import('node:fs');
  const write = promises.writeFile;
  promises.writeFile = async function (file, ...args) {
    if (phase === 'backup' && String(file).endsWith('0.copy')) process.exit(82);
    return write.call(this, file, ...args);
  };
  const open = promises.open;
  promises.open = async function (file, ...args) {
    if (phase.endsWith('before-index') && String(file).endsWith('index.lock')) process.exit(84);
    return open.call(this, file, ...args);
  };
  const rename = promises.rename;
  promises.rename = async function (from, to) {
    const result = await rename.call(this, from, to);
    if (phase.endsWith('after-index') && String(from).endsWith('index.lock')) process.exit(85);
    return result;
  };
  const apply = WriteGate.prototype.apply;
  WriteGate.prototype.apply = async function (...args) {
    await apply.apply(this, args);
    if (phase === 'after-rules') process.exit(83);
  };
  const fetch = GitAdapter.prototype.fetch;
  if (phase === 'fetch')
    GitAdapter.prototype.fetch = async function (...args) {
      await fetch.apply(this, args);
      process.exit(78);
    };
  const ff = GitAdapter.prototype.fastForward;
  if (phase === 'ff-after' || phase === 'migrate-after')
    GitAdapter.prototype.fastForward = async function (...args) {
      await ff.apply(this, args);
      process.exit(79);
    };
  if (phase === 'migrate' || phase === 'ff-before')
    GitAdapter.prototype.fastForward = async () => process.exit(77);
  const push = GitAdapter.prototype.push;
  GitAdapter.prototype.push = async function (...args) {
    await push.apply(this, args);
    process.exit(76);
  };
  const engine = new SyncEngine({
    useSystemGit: true,
    coordinator: new VaultCoordinator({ stateDir: join(dirname(root), 'profile') }),
  });
  engine.setRoot(root);
  if (phase.startsWith('commit-')) {
    engine.registerWrites(root, [
      {
        path: 'doc.md',
        sha256: createHash('sha256')
          .update(readFileSync(join(root, 'doc.md')))
          .digest('hex'),
      },
    ]);
    await engine.commitAuto('example');
  }
  await engine.sync({ strategy: 'rebase' });
  process.exit(1);
}
const { promises } = await import('node:fs');
const rename = promises.rename;
const unlink = promises.unlink;
promises.rename = async (a, b) => {
  if (process.argv[3] === 'prepare' && b.endsWith('write.json')) process.exit(74);
  return rename(a, b);
};
promises.unlink = async (file) => {
  await unlink(file);
  if (process.argv[3] === 'finish' && file.endsWith('write.json')) process.exit(75);
};
const gate = new WriteGate(new VaultCoordinator({ stateDir: join(dirname(root), 'profile') }), {
  onPhase(j) {
    if (!process.argv[3] && j.phase === 'applying' && j.completed === 1) process.exit(73);
  },
});
await gate.write(root, [
  {
    path: 'doc.md',
    base: createHash('sha256')
      .update(readFileSync(join(root, 'doc.md')))
      .digest('hex'),
    bytes: Buffer.from('recovered'),
  },
  { path: 'file.xlsx', base: null, bytes: Buffer.from([255, 1, 0]) },
]);
