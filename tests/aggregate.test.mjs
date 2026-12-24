import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { readJson, run, tempDir, write } from './helpers.mjs';

const rating = (flow, scores, findings = []) => ({
  flow,
  screens: [{ screen: 'form', scores: { usability: scores, consistency: scores, beauty: scores } }],
  flow_consistency: scores,
  findings,
});
const finding = (id, severity = 'major') =>
  ({ id, severity, dimension: 'usability', screens: ['form'], location: 'the button', observed: `${id} is wrong` });

test('takes the median of the raters and counts how many agree', t => {
  const dir = tempDir(t);
  write(dir, 'r1/ratings/signup.a.json', rating('signup', 4, [finding('small-button')]));
  write(dir, 'r1/ratings/signup.b.json', rating('signup', 9, [finding('button-size', 'nit')]));
  write(dir, 'r1/ratings/signup.c.json', rating('signup', 6));
  const r = run('aggregate.sh', [path.join(dir, 'r1')]);
  assert.equal(r.code, 0, r.err);
  assert.equal(readJson(dir, 'r1/scores.json').screens['signup/form'].usability, 6);
  assert.deepEqual(readJson(dir, 'r1/findings.json').map(f => [f.id, f.support]), [['small-button', 2], ['button-size', 2]]);
});

test('merges the same measured problem from several screenshots', t => {
  const dir = tempDir(t);
  write(dir, 'r1/ratings/signup.a.json', rating('signup', 8));
  const axe = [{ id: 'color-contrast', impact: 'serious', help: 'Low contrast', count: 1, targets: ['p'] }];
  write(dir, 'r1/signup/form-desktop.axe.json', axe);
  write(dir, 'r1/signup/form-mobile.axe.json', axe);
  run('aggregate.sh', [path.join(dir, 'r1')]);
  const found = readJson(dir, 'r1/findings.json');
  assert.equal(found.length, 1);
  assert.equal(found[0].files.length, 2);
  assert.equal(found[0].support, 'measured');
});

test('--prev keeps the scores and open findings of flows that were not re-rated', t => {
  const dir = tempDir(t);
  const [r1, r2, r3] = ['r1', 'r2', 'r3'].map(r => path.join(dir, r));
  write(r1, 'ratings/signup.a.json', rating('signup', 5, [finding('signup-problem')]));
  write(r1, 'ratings/pay.a.json', rating('pay', 5, [finding('pay-problem')]));
  write(r1, 'signup/form.axe.json', [{ id: 'old-axe', impact: 'minor', help: 'Measured in round 1' }]);
  write(r2, 'ratings/pay.a.json', rating('pay', 9));
  write(r3, 'ratings/pay.a.json', rating('pay', 10));

  run('aggregate.sh', [r1]);
  const second = run('aggregate.sh', [r2, '--prev', r1]);
  assert.equal(second.code, 0, second.err);
  assert.equal(readJson(r2, 'scores.json').screens['signup/form'].carried, true);
  assert.equal(readJson(r2, 'scores.json').screens['pay/form'].usability, 9);
  // The re-rated flow's old finding and the old measured one are gone; the untouched flow's is still open.
  assert.deepEqual(readJson(r2, 'findings.json').map(f => [f.id, f.carried]), [['signup-problem', true]]);
  assert.match(second.out, /1 carried\tsignup\/form/);

  // It must survive more than one round.
  run('aggregate.sh', [r3, '--prev', r2]);
  assert.deepEqual(readJson(r3, 'findings.json').map(f => f.id), ['signup-problem']);
});

test('says what is missing', t => {
  const dir = tempDir(t);
  assert.equal(run('aggregate.sh', []).code, 2);
  assert.match(run('aggregate.sh', [dir]).err, /no ratings directory/);
});
