import './process-loader.mjs';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

const { SyncEngine } = await import('../../src/git/sync-engine.ts');
const { VaultCoordinator } = await import('../../src/sync/coordinator.ts');
const root = process.argv[2];
let events = [];
const coordinator = new VaultCoordinator({
  observe({ root: _root, ownerToken: _token, ...event }) {
    if (event.kind === 'auto-sync') events.push({ ...event, observedAt: Date.now() });
  },
});
const engine = new SyncEngine({ useSystemGit: true, coordinator });
engine.setRoot(root);
process.on('message', async ({ order, i }) => {
  events = [];
  engine.configureAutoSync(300);
  const barrier = coordinator.run(root, 'barrier', async () => {});
  engine.scheduler.trigger('timer');
  for (const source of order) engine.scheduler.trigger(source);
  await barrier;
  const deadline = Date.now() + 20000;
  while (engine.scheduler.state.phase !== 'scheduled' && Date.now() < deadline) await sleep(15);
  const phase = engine.scheduler.state.phase;
  engine.stopAutoSync();
  process.send({ i, pid: process.pid, phase, events });
});
process.on('disconnect', () => process.exit(0));
process.send({ pid: process.pid, phase: 'ready' });
