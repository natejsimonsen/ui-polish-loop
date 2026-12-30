// Needs agent-browser and a browser. Skipped otherwise.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { readJson, run, runAsync, tempDir, write } from './helpers.mjs';

const skip = spawnSync('agent-browser', ['--version']).error ? 'agent-browser is not installed here' : false;

// The page measures itself for two seconds, then shows the result as a font size the audit reads back.
const PAGE = `<!doctype html><title>t</title><button style="width:60px;height:60px">Go</button><p id="p">text</p><script>
  const start = Date.now(), ids = Array.from({ length: 50 }, () => Math.random());
  setTimeout(() => {
    const frozen = Date.now() === start && new Date().toISOString() === '2026-01-15T10:00:00.000Z';
    const good = frozen && new Set(ids).size === 50;
    document.querySelector('#p').style.fontSize = good ? '33px' : '11px';
    document.body.dataset.done = 'yes';
  }, 2000);
</script>`;

test('freezes the date, keeps timers running and gives different random numbers', { skip }, t => {
  const dir = tempDir(t);
  write(dir, 'page.html', PAGE);
  write(dir, 'steps.json', [
    { action: 'goto', url: `file://${dir}/page.html` },
    { action: 'wait', selector: '[data-done]' },
    { action: 'shot', name: 'page' },
  ]);
  const r = run('capture.sh', ['--steps', path.join(dir, 'steps.json'), '--out-dir', dir, '--audit']);
  assert.equal(r.code, 0, r.err);
  assert.ok('33px' in readJson(dir, 'page-1440x900-light.audit.json').values.type);
});

// The page writes what it sees as font sizes: 41px for a touch screen, 43px for a saved login, 47px
// once the clicked button lost its focus.
const APP = `<!doctype html><html lang="en"><title>t</title><style>button:focus-visible{outline:4px solid blue}</style>
  <button style="width:60px;height:60px" onblur="document.querySelector('#blur').style.fontSize = '47px'">Go</button><button style="width:20px;height:20px;outline:none">x</button>
  <img src="data:," width="9" height="9"><p id="touch">t</p><p id="login">l</p><p id="blur">b</p><script>
  if (matchMedia('(hover: none) and (pointer: coarse)').matches) document.querySelector('#touch').style.fontSize = '41px';
  if (localStorage.token === 'abc' && document.cookie.includes('sid=1')) document.querySelector('#login').style.fontSize = '43px';
</script>`;

test('uses a saved login, a touch screen, axe, a states sheet and video', { skip }, async t => {
  const dir = tempDir(t);
  const server = http.createServer((_, res) => res.setHeader('content-type', 'text/html').end(APP));
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  write(dir, 'auth.json', {
    cookies: [{ name: 'sid', value: '1', domain: '127.0.0.1', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }],
    origins: [{ origin, localStorage: [{ name: 'token', value: 'abc' }] }],
  });
  write(dir, 'flow.json', [
    { action: 'goto', url: origin },
    { action: 'click', selector: 'button' },
    { action: 'shot', name: 'home' },
    { action: 'click', selector: 'button' },
    { action: 'states', selector: '#touch', name: 'touch' },
    { action: 'wait', selector: '#blur[style*="47px"]' },
    { action: 'click', selector: 'button' },
    { action: 'states', selector: 'button', name: 'buttons' },
  ]);
  // Not spawnSync: that would block the server above.
  const r = await runAsync('capture.sh', ['--steps', path.join(dir, 'flow.json'), '--out-dir', dir, '--viewport', 'mobile',
    '--auth', path.join(dir, 'auth.json'), '--axe', '--audit', '--video']);
  assert.equal(r.code, 0, r.err);
  const audit = readJson(dir, 'home-390x844-light.audit.json');
  assert.ok('41px' in audit.values.type, 'touch screen');
  assert.ok('43px' in audit.values.type, 'saved login');
  assert.equal(audit.small_targets.length, 1);
  assert.equal(audit.no_focus_indicator.length, 1);
  assert.ok(readJson(dir, 'home-390x844-light.axe.json').some(v => v.id === 'image-alt' && v.targets[0] === 'img'));
  const png = fs.readFileSync(path.join(dir, 'home-390x844-light.png'));
  assert.equal(png.readUInt32BE(16), 780, 'two pixels per point');
  for (const f of ['buttons-390x844-light.png', 'flow-390x844-light.webm']) assert.ok(fs.statSync(path.join(dir, f)).size > 1000, f);
  if (process.env.KEEP) fs.cpSync(dir, process.env.KEEP, { recursive: true });
});
