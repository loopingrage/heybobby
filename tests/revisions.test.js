const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createRevisions } = require('../studio-revisions');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bobby-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'apps.json');
  fs.writeFileSync(file, '[]');
  const app = { id: 'first', js: 'throw new Error("must not execute")' };
  const revisions = createRevisions(file, dir);
  const stage = () => revisions.stage([], [app], [app], 'session');
  return { file, app, revisions, stage };
}

test('stage is inert, decline preserves cards, install can be undone once', t => {
  const { file, revisions, stage, app } = fixture(t);
  const token = stage();
  assert.equal(fs.readFileSync(file, 'utf8'), '[]');
  assert.equal(revisions.review(token, false), null);
  assert.throws(() => revisions.review(token, true));
  revisions.review(stage(), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), [app]);
  assert.equal(revisions.canUndo(), true);
  assert.deepEqual(revisions.undo(), []);
  assert.equal(revisions.canUndo(), false);
});

test('a concurrent edit prevents both stale installs and stale restores', t => {
  const { file, revisions, stage } = fixture(t);
  const stale = stage();
  revisions.review(stage(), true);
  fs.writeFileSync(file, '[{"id":"elsewhere"}]');
  assert.throws(() => revisions.review(stale, true));
  assert.throws(() => revisions.undo());
  assert.equal(fs.readFileSync(file, 'utf8'), '[{"id":"elsewhere"}]');
});

test('invalid JavaScript never reaches review and shipped cards parse', t => {
  const { revisions } = fixture(t);
  assert.throws(() => revisions.stage([], [], [{ js: 'bad(' }]), SyntaxError);
  for (const app of require('../pi/hud/custom_apps.json')) new Function('root','api',app.js);
});
