// Keep school details outside shared cards, custom app state, snapshots and cloud prompts.
(() => {
  if (location.hostname !== 'localhost' || window !== window.top) return;
  const list = document.getElementById('homeworkList');
  const count = document.getElementById('hwCount');
  if (!list || !count) return;
  let agenda = {};
  let loading = false;
  const observer = new MutationObserver(render);
  function element(tag, className, label) {
    const el = document.createElement(tag);
    el.className = className;
    if (label) el.textContent = label;
    return el;
  }
  function render() {
    observer.disconnect();
    list.querySelectorAll('[data-school]').forEach(node => node.remove());
    const personal = list.querySelectorAll('.row-card:not(.done)').length;
    const empty = list.querySelector('.empty-state');
    if (empty) empty.hidden = !!agenda.items?.length;
    const school = agenda.items || [];
    count.textContent = (personal + school.filter(row => !row.done).length) + ' DUE';
    if (agenda.updated) {
      const group = document.createDocumentFragment();
      const summary = element('div', 'row-meta',
        (agenda.stale ? 'Old copy · ' : 'School · ') + agenda.updated + ' · Checks stay here');
      summary.dataset.school = '';
      group.append(summary);
      for (const item of school) {
        const row = element('div', 'row-card' + (item.done ? ' done' : ''));
        row.dataset.school = '';
        const check = element('button', 'poke-check' + (item.done ? ' checked' : ''));
        check.type = 'button';
        check.setAttribute('aria-label', 'Toggle on Bobby only');
        check.setAttribute('aria-pressed', String(item.done));
        check.onclick = () => refresh(item.id);
        const body = element('div', 'row-body');
        const meta = element('div', 'row-meta');
        meta.append(element('span', 'subj-pill', item.subject), element('span', '', item.due));
        body.append(element('div', 'row-title', item.title), meta);
        row.append(check, body);
        group.append(row);
      }
      list.prepend(group);
    }
    observer.observe(list, {childList: true});
  }
  async function refresh(toggle) {
    if (loading) return;
    loading = true;
    try {
      const response = await fetch('/api/school', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({toggle}), cache:'no-store', signal:AbortSignal.timeout(5000)
      });
      agenda = response.ok ? await response.json() : {};
    } catch (_) {
      agenda = {};
    } finally {
      loading = false;
      render();
    }
  }
  refresh();
  setInterval(refresh, 60000);
})();
