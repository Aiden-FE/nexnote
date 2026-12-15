// Exercise the profile lock used by the previous desktop bootstrap and the new preflight.
// No BrowserWindow, existing user profile, or real vault is involved.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, existsSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
const require = createRequire(import.meta.url);
const electron = require('electron');
const dir = mkdtempSync(join(tmpdir(), 'nexnote-profile-test-'));
const fixture = join(dir, 'probe.cjs');
const file = (key) => join(dir, key);
writeFileSync(
  fixture,
  `
 const {app}=require('electron');
 const {existsSync,writeFileSync}=require('node:fs');
 const {join}=require('node:path');
 const path=name=>join(__dirname,name);
 const role=process.env.NEXNOTE_PROBE;
 app.setPath('userData',__dirname);
 const allowed=app.requestSingleInstanceLock();
 if(role==='legacy'&&allowed){
   app.on('second-instance',()=>{});
   app.whenReady().then(()=>{
     writeFileSync(path('ready'),'1');
     const stop=setInterval(()=>{if(existsSync(path('done'))){clearInterval(stop);app.quit()}},50);
     setTimeout(()=>app.exit(3),30000).unref();
   });
 }else{
  writeFileSync(path(role),String(allowed&&app.hasSingleInstanceLock()));
  app.quit();
 }
`,
);
function open(role) {
  const env = { ...process.env, NEXNOTE_PROBE: role };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [fixture], { windowsHide: true, env, stdio: 'ignore' });
  return once(child, 'exit').then(([code]) => code);
}
const holder = open('legacy');
try {
  for (let n = 0; n < 200 && !existsSync(file('ready')); n++) await delay(50);
  assert.ok(existsSync(file('ready')), 'holder failed to start');
  assert.equal(await open('occupied'), 0);
  assert.equal(readFileSync(file('occupied'), 'utf8'), 'false');
  writeFileSync(file('done'), '1');
  assert.equal(await holder, 0);
  assert.equal(await open('released'), 0);
  assert.equal(readFileSync(file('released'), 'utf8'), 'true');
  console.log(
    JSON.stringify({
      platform: process.platform,
      version: require('electron/package.json').version,
      at: new Date().toISOString(),
      scenario: 'profile-lock',
      occupied: 'blocked',
      released: 'available',
    }),
  );
} finally {
  writeFileSync(file('done'), '1');
  await holder;
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
