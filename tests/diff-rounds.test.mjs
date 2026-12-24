import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { run, tempDir, write } from './helpers.mjs';

test('lists changed, new and missing screenshots, and the flows to re-rate', t => {
  const dir = tempDir(t);
  write(dir, 'r1/signup/form.png', 'same');
  write(dir, 'r2/signup/form.png', 'same');
  write(dir, 'r1/pay/card.png', 'before');
  write(dir, 'r2/pay/card.png', 'after');
  write(dir, 'r2/pay/card.diff.png', 'odiff output, not a screenshot');
  write(dir, 'r1/settings/old.png', 'x');
  write(dir, 'r2/home/new.png', 'x');
  const r = run('diff-rounds.sh', [path.join(dir, 'r1'), path.join(dir, 'r2')], { cwd: dir });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, `# changed
pay/card.png
# new or missing
new home/new.png
missing settings/old.png
# flows to re-rate
home
pay
settings
`);
});
