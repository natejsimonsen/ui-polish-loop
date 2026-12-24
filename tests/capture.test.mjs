// Needs Playwright and a browser: run it from a folder where `playwright` resolves. Skipped otherwise.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { readJson, run, tempDir, write } from './helpers.mjs';

let skip = false;
try { createRequire(path.join(process.cwd(), 'x.js')).resolve('playwright'); } catch { skip = 'playwright is not installed here'; }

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
