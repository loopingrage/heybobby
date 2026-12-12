// Keep generated JavaScript inert until the builder reviews the proposed change.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function createRevisions(appFile, dataDir) {
  const backup = path.join(dataDir, 'previous-apps.json');
  const drafts = new Map();
  const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const current = () => fs.existsSync(appFile) ? JSON.parse(fs.readFileSync(appFile, 'utf8')) : [];
  function write(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  function stage(base, apps, changes, sessionId) {
    for (const app of changes) {
      // Parse only. Never execute model output in the Mission Control process.
      new Function('root', 'api', app.js);
    }
    if (drafts.size >= 12) drafts.delete(drafts.keys().next().value);
    const token = crypto.randomUUID();
    drafts.set(token, { base: digest(base), apps, sessionId, appId: changes[0].id });
    return token;
  }

  function review(token, install) {
    const draft = drafts.get(token);
    drafts.delete(token);
    if (!draft) throw Error('Draft expired. Ask for a new version.');
    if (!install) return null;
    const before = current();
    if (digest(before) !== draft.base) throw Error('Cards changed during review. Rebuild against the latest version.');
    write(backup, { before, after: digest(draft.apps) });
    write(appFile, draft.apps);
    return draft;
  }

  function canUndo() {
    if (!fs.existsSync(backup)) return false;
    return JSON.parse(fs.readFileSync(backup, 'utf8')).after === digest(current());
  }

  function undo() {
    if (!canUndo()) throw Error('Cards changed since the last install. Nothing was overwritten.');
    const { before } = JSON.parse(fs.readFileSync(backup, 'utf8'));
    write(appFile, before);
    fs.unlinkSync(backup);
    return before;
  }
  return { stage, review, canUndo, undo };
}
module.exports = { createRevisions };
