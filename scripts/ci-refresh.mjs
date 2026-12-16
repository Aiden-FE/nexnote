// Record idle window cadence separately from the packaged graph benchmark.
// No threshold, render settings or app state are changed by this probe.
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const { _electron } = createRequire(import.meta.url)(
  '../node_modules/.cache/nexnote-packaged-qa/node_modules/playwright-core',
);
const home = mkdtempSync(join(tmpdir(), 'nexnote-refresh-'));
const env = { ...process.env, HOME: home, USERPROFILE: home };
delete env.ELECTRON_RUN_AS_NODE;
delete env.NEXNOTE_SMOKE;
const app = await _electron.launch({
  executablePath: resolve(process.argv[2]),
  args: [
    '--user-data-dir=' + home,
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    ...process.argv.slice(3),
  ],
  env,
  timeout: process.env.NEXNOTE_QA_ROSETTA === '1' ? 120000 : 30000,
});
try {
  console.log('[install] Electron connected, waiting for window');
  const page = await app.firstWindow({
    timeout: process.env.NEXNOTE_QA_ROSETTA === '1' ? 120000 : 30000,
  });
  await page.waitForFunction(() => !!window.nexnote);
  const display = await app.evaluate(({ screen, app }) => {
    const { displayFrequency, scaleFactor, size } = screen.getPrimaryDisplay();
    return {
      displayFrequency,
      scaleFactor,
      size,
      compositor: app.getGPUFeatureStatus().gpu_compositing,
    };
  });
  const sample = await page.evaluate(async () => {
    const tick = () => new Promise(requestAnimationFrame);
    for (let i = 0; i < 25; i++) await tick();
    const start = performance.now();
    let frames = 0;
    while (performance.now() - start < 3000) {
      await tick();
      frames++;
    }
    return {
      frames,
      idleFps: (frames * 1000) / (performance.now() - start),
      visible: document.visibilityState,
    };
  });
  console.log(
    '[cadence]',
    JSON.stringify({ ...display, ...sample, options: process.argv.slice(3) }),
  );
} finally {
  await app.close();
}
