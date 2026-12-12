// Passed into the sandbox with the public index. No parent or network access needed.
function createDex(rows) {
  const normalize = value => String(value).toLowerCase().normalize('NFD')
    .replace(/♀/g,'f').replace(/♂/g,'m').replace(/[^a-z0-9]/g,'');
  const sound = key => key.replace(/ph/g,'f').replace(/qu|ck|ch|c|q/g,'k')
    .replace(/z/g,'s').replace(/ee|ea|ie|y/g,'i').replace(/(.)\1+/g,'$1')
    .replace(/(?!^)[aeiou]/g,'');
  const aliases = {
    // Observed in synthetic Wit speech, including 'scan' joined to the name.
    rakewasup:'rayquaza', darados:'gyarados', mutwo:'mewtwo', arcias:'arceus',
    balbasor:'bulbasaur', dgenger:'gengar', garcom:'garchomp',
    rayquasar:'rayquaza', raykwaza:'rayquaza', rayquayza:'rayquaza',
    metoo:'mewtwo', mewtwo:'mewtwo', mew2:'mewtwo', metwo:'mewtwo',
    garydose:'gyarados', geardose:'gyarados', gearadose:'gyarados',
    charishard:'charizard', charizzard:'charizard', loucario:'lucario',
    rcus:'arceus', arseeus:'arceus', pickachew:'pikachu',peekatchoo:'pikachu', peekatyou:'pikachu',
    evie:'eevee', evee:'eevee', gengar:'gengar', garchomp:'garchomp',
    nidoranfemale:'nidoran-f', nidoranmale:'nidoran-m', mimejunior:'mime-jr',
    mistermime:'mr-mime', hooh:'ho-oh', farfetched:'farfetchd', porygontwo:'porygon2'
  };
  const exact = new Map();
  const entries = rows.map(([id, slug, family, species]) => {
    const name = species || slug;
    const key = normalize(name);
    const item = { id, slug, family, key, sound:sound(key),
      label:name.split('-').map(w => w[0].toUpperCase()+w.slice(1)).join(' ') };
    for (const k of [key,normalize(slug),String(id)]) exact.set(k,item);
    const form = slug.match(/^(.+)-(mega|alola|galar|hisui|paldea)(.*)$/);
    if (form) {
      const [,base,region,suffix] = form;
      const prefix = {alola:'alolan',galar:'galarian',hisui:'hisuian',paldea:'paldean'}[region] || region;
      exact.set(normalize(prefix+base+suffix),item);
    }
    return item;
  });
  function distance(a,b) {
    const d = Array.from({length:b.length+1},(_,i)=>i);
    for (let i=1;i<=a.length;i++) {
      let prev = d[0]++;
      for (let j=1;j<=b.length;j++) {
        const old = d[j];
        d[j] = Math.min(old+1,d[j-1]+1,prev+Number(a[i-1]!==b[j-1]));
        prev = old;
      }
    }
    return d[b.length];
  }
  function spokenNumber(query) {
    const digits = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
    const tens = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
    const words = query.toLowerCase().split(/[ -]+/);
    if (words.every(w=>digits.slice(0,10).includes(w))) return words.map(w=>digits.indexOf(w)).join('');
    let value = 0;
    for (const word of words) {
      if (digits.includes(word)) value += digits.indexOf(word);
      else if (tens.includes(word)) value += (tens.indexOf(word)+2)*10;
      else if (word==='hundred' || word==='thousand') value *= word==='hundred' ? 100 : 1000;
      else if (word!=='and') return query;
    }
    return String(value);
  }
  function match(query, learned=[], favorites=[]) {
    const key = normalize(spokenNumber(String(query).replace(/^(?:pok[eé]dex\s*)?(?:number|#)\s*/i,''))).replace(/^0+(?=\d)/,'');
    const taught = learned.find(([k]) => k === key)?.[1];
    const hit = exact.get(key) || exact.get(normalize(taught || aliases[key] || ''));
    if (hit) return { hit };
    if (key === 'nidoran') return {choices:['nidoranf','nidoranm'].map(k=>exact.get(k))};
    if (!key || key.length>40 || /^\d+$/.test(key)) return { choices:[] };
    const spoken = sound(key);
    const best = [];
    let near = 0;
    for (const item of entries) {
      const delta = Math.abs(key.length-item.key.length);
      if (delta > 5) continue;
      const edits = distance(key,item.key);
      if (edits === 1) near++;
      const same = spoken.length>=3 && spoken===item.sound;
      const score = edits/Math.max(key.length,item.key.length)
        - (same ? .18 : 0) - (favorites.includes(item.slug) ? .04 : 0);
      if (score > .52 || (best.length===3 && score>=best[2].score)) continue;
      best.push({item,score,edits});
      best.sort((a,b)=>a.score-b.score);
      best.length = Math.min(best.length,3);
    }
    const first = best[0];
    if (first && near === 1 && key.length>=6 && first.edits===1 && first.score<.18 &&
        (best[1]?.score ?? 1)-first.score>.12) return {hit:first.item};
    return { choices:best.map(v=>v.item) };
  }
  return { normalize, exact, entries, match };
}

function scannerControls(dex, root, api, load) {
  const input = root.querySelector('#pokeSearchInput');
  const actions = root.querySelector('.rotom-actions');
  let learned = api.load('pronunciations', []);
  let favorites = api.load('favorites', []);
  let choices = [], latest = '', current;
  const panel = document.createElement('section');
  panel.className = 'dex-lesson';
  panel.hidden = true;
  panel.setAttribute('aria-label','Pokémon names');
  root.querySelector('.rotom-scanner').append(panel);

  function add(parent,tag,text) {
    const el = document.createElement(tag);
    el.textContent = text;
    parent.append(el);
    return el;
  }
  function button(parent,text,handler) {
    const b = add(parent,'button',text);
    b.dataset.control = text;
    b.type = 'button';
    b.className = 'dex-btn';
    b.onclick = handler;
    return b;
  }
  function report() {
    api.reportState({ currentPokemon:current?.label, pokedexId:current?.id,
      favoriteIds:favorites.map(s=>dex.exact.get(dex.normalize(s))?.id), choiceCount:choices.length, options:choices.map(c=>c.label) });
  }
  function close() {
    panel.hidden = true;
    choices = [];
    report();
  }
  function open(title) {
    panel.replaceChildren();
    panel.hidden = false;
    panel.scrollTop = 0;
    const head = add(panel,'header','');
    add(head,'strong',title);
    button(head,'Close',close);
    return add(panel,'div','');
  }
  const favorite = button(actions,'☆',()=>{
    if (!current) return;
    favorites = favorites.includes(current.slug) ? favorites.filter(s=>s!==current.slug)
      : [current.slug,...favorites].slice(0,24);
    api.save('favorites',favorites);
    update(current.slug);
    report();
  });
  function update(slug) {
    current = dex.exact.get(dex.normalize(slug));
    const saved = favorites.includes(slug);
    favorite.textContent = saved ? '★' : '☆';
    favorite.setAttribute('aria-label',saved ? 'Remove favorite' : 'Add favorite');
  }
  function choose(item) {
    close();
    input.value = item.label;
    return load(item.slug);
  }
  function teach(target) {
    choices = [];
    report();
    const form = open('Teach Bobby');
    add(form,'p','Save a name shortcut on this device. Use only Pokémon names.');
    const left = add(form,'label','What Bobby heard');
    const heard = add(left,'input','');
    heard.placeholder = 'What Bobby heard';
    heard.value = latest;
    const right = add(form,'label','Correct name or number');
    const correct = add(right,'input','');
    correct.placeholder = 'Correct name or number';
    correct.value = target?.label || '';
    for (const field of [heard,correct]) {
      field.maxLength = 40;
      field.setAttribute('aria-label',field.placeholder);
    }
    const note = add(form,'p','');
    button(form,'Save shortcut',()=>{
      const key = dex.normalize(heard.value);
      const item = dex.exact.get(dex.normalize(correct.value));
      if (!item || key.length<2 || /^\d+$/.test(key) || dex.exact.has(key)) {
        note.textContent = 'Use a new sound-alike on the left and an exact Pokédex name or number on the right.';
        return;
      }
      learned = [[key,item.slug,heard.value.trim()],...learned.filter(([k])=>k!==key)].slice(0,100);
      api.save('pronunciations',learned);
      latest = '';
      choose(item);
    });
    const list = add(panel,'div','');
    add(list,'h3','My shortcuts');
    if (!learned.length) add(list,'p','Your saved names will appear here.');
    for (const [key,slug,label] of learned) {
      const line = add(list,'header',label+' → '+slug);
      button(line,'Forget',()=>{
        learned = learned.filter(([k])=>k!==key);
        api.save('pronunciations',learned);
        teach(target);
      });
    }
  }
  button(actions,'Teach Bobby',()=>teach(current));
  function show(items,title,offset=0) {
    const grid = open(title);
    grid.className = 'dex-options';
    choices = items.slice(offset,offset+3);
    report();
    choices.forEach((item,i)=>{
      const tile = add(grid,'div','');
      const pick = button(tile,(i+1)+' · '+item.label,()=>choose(item));
      const image = document.createElement('img');
      image.alt = '';
      image.src = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/'+item.id+'.png';
      image.onerror = () => image.remove();
      pick.prepend(image);
      if (latest) button(tile,'Teach this name',()=>teach(item));
    });
    if (items.length>3) button(panel,'More cards',()=>show(items,title,offset+3>=items.length?0:offset+3));
    if (!choices.length && !latest) {
      add(grid,'p',title==='Favorites' ? 'Tap the star on a card to keep it here.' : 'No other evolutions in this family.');
      return;
    }
    if (!choices.length) button(grid,'Teach Bobby',()=>teach());
    add(panel,'p',choices.length>1 ? 'Tap a card or say “Hey Bobby, number two”.' : choices.length ? 'Tap to open this card.' : 'Try a Pokédex number or add a shortcut.');
  }
  function scan(query) {
    latest = String(query).trim().slice(0,64);
    const result = dex.match(latest,learned,favorites);
    if (result.hit) return choose(result.hit);
    show(result.choices,result.choices.length ? 'Which one did you mean?' : 'I missed that name');
    return {success:false, choices:choices.map(c=>c.label)};
  }
  function select(index,expected) {
    if (expected && choices[index]?.label !== expected) return {success:false};
    return choices[index] ? choose(choices[index]) : {success:false};
  }
  button(root.querySelector('.rotom-chips'),'Family',()=>{
    latest = '';
    if (current) show(dex.entries.filter(e=>e.family===current.family && e.id!==current.id && e.id<10000),'Evolution family');
  });
  button(root.querySelector('.rotom-chips'),'Favorites',()=>{
    latest = '';
    show(favorites.map(slug=>dex.exact.get(dex.normalize(slug))).filter(Boolean),'Favorites');
  });
  return {scan,select,update, report};
}

if (typeof module !== 'undefined') module.exports = {createDex};
