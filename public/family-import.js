(() => {
  const form = document.getElementById('familyImport');
  const files = document.getElementById('familyFiles');
  const status = document.getElementById('importStatus');
  const password = document.getElementById('importPassword');
  form.onsubmit = async event => {
    event.preventDefault();
    const kind = event.submitter.value;
    const clear = kind.startsWith('clear-');
    const selected = clear ? [] : Array.from(files.files);
    if (!clear && (!selected.length || selected.reduce((n, f) => n + f.size, 0) > 5000000)) {
      status.textContent = 'Select files totaling up to 5 MB.';
      return;
    }
    if (!confirm((clear ? 'Remove' : 'Replace') + ' the saved ' +
      (kind.endsWith('school') ? 'school calendar' : 'places list') + ' on the Pi?')) return;
    status.textContent = 'Updating the Pi…';
    try {
      const payload = await Promise.all(selected.map(async f => ({name:f.name, text:await f.text()})));
      const response = await fetch('/api/family/import', {method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({kind, files:payload, password:password.value})});
      if (!response.ok) throw Error();
      const result = await response.json();
      status.textContent = clear ? 'Removed from the Pi.' : result.count + ' items saved on the Pi.';
    } catch (_) {
      status.textContent = 'Update failed. Check your Pi password, file format, and installed Pi software.';
    } finally {
      form.reset();
    }
  };
  document.getElementById('lock').addEventListener('click', () => {form.reset(); status.textContent = '';});
})();
