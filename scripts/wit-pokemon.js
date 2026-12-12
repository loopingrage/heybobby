// Seed only public species names. Never replace an existing Wit vocabulary.
const dex = require('../pi/hud/pokedex.json');
const token = process.env.WIT_AI_TOKEN;
const keywords = dex.filter(row => row[3]).map(([, , , name]) =>
  ({ keyword: name.replaceAll('-', ' '), synonyms: [] }));
async function wit(path, data) {
  const response = await fetch('https://api.wit.ai/entities' + path + '?v=20240304', {
    method: data ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: data && JSON.stringify(data),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw Error('Wit entity request returned ' + response.status);
  return response.json();
}
async function main() {
  if (!token) throw Error('Set WIT_AI_TOKEN first');
  const entities = await wit('');
  if (!entities.some(e => e.name === 'pokemon')) {
    if (!process.argv.includes('--create')) throw Error('Missing pokemon entity. Pass --create to add it.');
    await wit('', { name: 'pokemon', roles: ['pokemon'], lookups: ['keywords'], keywords });
  }
  const entity = await wit('/pokemon');
  const names = new Set(entity.keywords.map(row => row.keyword));
  const missing = keywords.filter(row => !names.has(row.keyword));
  console.log(names.size, 'Wit keywords;', missing.length, 'missing species');
  if (missing.length) process.exitCode = 1;
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
