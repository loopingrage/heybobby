const test = require('node:test');
const assert = require('node:assert/strict');
const rows = require('../pi/hud/pokedex.json');
const dex = require('../pi/hud/scanner').createDex(rows);

test('species, forms and numbers round trip through the local index', () => {
  for (const [id,slug,,name] of rows) {
    for (const query of [slug, String(id), name || slug]) assert.equal(dex.match(query).hit.id,id,query);
  }
  for (const [query,name] of Object.entries({
    'rake was up':'rayquaza',darados:'gyarados','MU two':'mewtwo',arcias:'arceus',
    balbasor:'bulbasaur',dgenger:'gengar',garcom:'garchomp',evie:'eevee','jiggly puff':'jigglypuff',
    'ray quasar':'rayquaza', 'me too':'mewtwo','gary dose':'gyarados', 'char is hard':'charizard',
    'lou cario':'lucario','r c us':'arceus','pick a chew':'pikachu','Mega Charizard X':'charizard-mega-x',
    'number three hundred eighty four':'rayquaza','number zero two five':'pikachu',
    'Pokédex number 025':'pikachu','Mr. Mime':'mr-mime','Farfetch’d':'farfetchd'
  })) assert.equal(dex.match(query).hit.slug,name);
  assert.equal(dex.match('nidoran').choices.length,2);
  assert.equal(dex.match('nidoran',[['nidoran','nidoran-m']]).hit.slug,'nidoran-m');
  assert.equal(dex.match('zzzzzzzzz').hit,undefined);
});

test('single missing letter benchmark keeps ambiguous names in suggestions', () => {
  let auto=0, offered=0, missed=0;
  for (const [id,,,name] of rows) {
    if (name.length<6) continue;
    const query = name.slice(0,3)+name.slice(4);
    const {hit,choices} = dex.match(query);
    if (hit) {
      assert.equal(hit.id,id,query);
      auto++;
    } else if (choices.some(c=>c.id===id)) offered++;
    else missed++;
  }
  console.log({auto,offered,missed});
  assert(auto>650 && missed<10);
});
