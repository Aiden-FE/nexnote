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
if (['push', 'migrate'].includes(process.argv[3])) {
  const { SyncEngine } = await import('../../src/git/sync-engine.ts');
  const { GitAdapter } = await import('../../src/git/git-adapter.ts');
  if (process.argv[3] === 'migrate')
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
