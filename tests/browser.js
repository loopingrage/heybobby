// A disposable HTTP origin with fake devices and services. No vault or Pi required.
const assert = require('node:assert/strict');
const express = require('express');
const { chromium } = require('playwright');
const { once } = require('node:events');

async function checkTravel(browser, port) {
  const page = await browser.newPage({viewport:{width:1024,height:600},reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  let network = 'home', automatic = true, joined = false;
  const log = [], forecasts = [];
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const reply = json => route.fulfill({json});
    if (url.hostname==='api.open-meteo.com') return reply({
      current:{temperature_2m:url.searchParams.get('latitude')==='33.7'?48:65,
        wind_speed_10m:3,precipitation_probability:20,weather_code:0}
    });
    if (url.origin!=='http://localhost:8080') return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue({url:'http://127.0.0.1:'+port+'/device'+url.pathname});
    const body = req.postDataJSON()||{};
    switch (url.pathname.split('/').pop()) {
      case 'activity': log.push(body); break;
      case 'network': return reply({network,automatic});
      case 'automatic': automatic=body.enabled; break;
      case 'city': return reply({area:{latitude:network==='home'?37.7:33.7,longitude:-84.4}});
      case 'forecast': forecasts.push(body); break;
      case 'scan': return reply({networks:[{id:'test',name:'Family <b>Wi-Fi</b>',supported:true,strength:89}]});
      case 'join':
        joined = body.password==='test1234' && body.id==='test';
        network='away';
        break;
    }
    return reply({ok:true});
  });
  await page.goto('http://localhost:8080/');
  await page.getByText('65°F  Clear',{exact:true}).waitFor();
  await page.click('#menuFab');
  await page.click('#openNetwork');
  await page.locator('#networks button').click();
  assert.equal(await page.locator('#networkMessage b').count(),0);
  const taps = log.length;
  for (const key of 'test1234') await page.locator('#networkKeys').getByText(key,{exact:true}).click();
  assert.equal(await page.inputValue('#networkSecret'),'test1234');
  assert.ok(await page.locator('#networkKeys').evaluate(el=>el.getBoundingClientRect().bottom<=600));
  await page.click('#networkJoin');
  await page.getByText('48°F  Clear',{exact:true}).waitFor();
  assert.ok(joined);
  assert.equal(log.length,taps);
  assert.equal(await page.inputValue('#networkSecret'),'');
  assert.ok(forecasts.some(f=>f.network==='away' && f.forecast===null));
  await page.click('#closeNetwork');
  await page.click('#weatherSettings summary');
  await page.click('#weatherForget');
  await page.waitForFunction(()=>!document.getElementById('clockWeather').textContent);
  assert.equal(automatic,false);
  await page.close();
  console.log('Kiosk Wi-Fi keyboard, private controls, city change and opt-out passed');
}

async function checkVoiceLab(browser,origin) {
  const page = await browser.newPage({viewport:{width:1280,height:800}});
  page.setDefaultTimeout(5000);
  const voices = [{id:'standard123',name:'Standard',group:2},{id:'clone12345',name:'Clone',group:0},
    {id:'library123',name:'Library',group:1}];
  const previews = [], changes = [];
  await page.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin!==origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname==='/api/elevenlabs/preview') {
      previews.push(req.postDataJSON().elevenVoiceId);
      return route.fulfill({contentType:'audio/mpeg',body:'fake'});
    }
    if (url.pathname==='/api/setup/voice') changes.push(req.postDataJSON().voiceId);
    return route.fulfill({json:{ok:true, voices, vault:{elevenKey:'mock',elevenVoiceId:'standard123'},
      apps:[],sessions:[],runs:[],scenarios:[]}});
  });
  await page.goto(origin+'/?slide=13');
  await page.waitForSelector('#labVoice optgroup',{state:'attached'});
  assert.deepEqual(await page.locator('#labVoice option').evaluateAll(list=>list.map(el=>el.value)),
    ['clone12345','library123','standard123']);
  await page.selectOption('#labVoice','clone12345');
  await page.click('#previewVoiceBtn');
  await page.waitForSelector('#voiceAudio',{state:'visible'});
  assert.deepEqual(previews,['clone12345']);
  assert.equal(await page.inputValue('#elevenVoiceId'),'standard123');
  assert.deepEqual(changes,[]);
  await page.click('#applyVoice');
  await page.waitForFunction(()=>document.querySelector('#voicePicker').value==='clone12345');
  assert.deepEqual(changes,['clone12345']);
  assert.equal(await page.inputValue('#elevenVoiceId'),'clone12345');
  await page.close();
  console.log('Custom voices first, laptop preview isolation and explicit Pi selection passed');
}

async function checkClock(browser, origin) {
  const page = await browser.newPage({viewport:{width:1024,height:600}, reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  const noon = new Date(2026, 5, 1, 12);
  await page.clock.setFixedTime(noon);
  const requests = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    if (url.hostname.endsWith('.open-meteo.com')) {
      requests.push(url);
      if (url.pathname.endsWith('/search')) return route.fulfill({json:{results:[{latitude:40.712,longitude:-74.005}]}});
      return route.fulfill({json:{
        current:{temperature_2m:65.7, weather_code:61},
        daily:{sunrise:[+noon/1000-6*3600],sunset:[+noon/1000+8*3600]}
      }});
    }
    return route.abort();
  });
  await page.goto(origin+'/hud/');
  assert.equal(requests.length, 0);
  assert.equal(await page.getAttribute('body','data-appearance'),'light');
  await page.click('#menuFab');
  for (const scene of ['sf','tokyo','tahoe','lake','sf']) {
    await page.click('[data-scene="'+scene+'"]');
    assert.equal(await page.locator('.lookout > [data-art]:visible').count(),1);
    assert.ok(await page.isVisible('#view-'+scene));
  }
  await page.click('[data-mode="dark"]');
  await page.reload();
  assert.equal(await page.getAttribute('body','data-appearance'),'dark');
  assert.equal(await page.getAttribute('body','data-scene'),'sf');
  await page.click('#menuFab');
  await page.click('[data-mode="light"]');
  await page.click('#nightSwitch');
  assert.equal(await page.getAttribute('body','data-appearance'),'dark');
  await page.click('#nightSwitch');
  assert.equal(await page.getAttribute('body','data-appearance'),'light');
  await page.click('[data-mode="auto"]');
  await page.click('#closeDrawerBtn');
  assert.equal(await page.getAttribute('#homeClockCard','data-sky'), 'day');
  assert.equal(await page.locator('#stars').evaluate(el=>el.style.opacity), '0');
  assert.equal(await page.locator('#orb').evaluate(el=>el.getBoundingClientRect().y<180), true);
  await page.click('#menuFab');
  await page.click('#weatherSettings summary');
  for (const digit of '10001') await page.locator('#weatherKeys').getByText(digit,{exact:true}).click();
  await page.click('#weatherSearch button[type=submit]');
  await page.waitForFunction(()=>document.getElementById('clockWeather').textContent.includes('66°F  Rain'));
  assert.equal(requests.length,2);
  assert.equal(requests[1].searchParams.get('latitude'),'40.7');
  assert.equal(requests[1].searchParams.get('longitude'),'-74');
  assert.equal(await page.getAttribute('#precipitation','fill'), 'url(#showers)');
  await page.clock.setFixedTime(new Date(2026, 5, 1, 19));
  await page.reload();
  await page.waitForSelector('#sun', {state:'visible'});
  await page.click('#menuFab');
  await page.click('#weatherSettings summary');
  await page.click('#weatherForget');
  assert.equal(await page.textContent('#clockWeather'), '');
  assert.equal(await page.getAttribute('#homeClockCard','data-sky'), 'moon');
  assert.equal(await page.getAttribute('body','data-appearance'),'dark');
  assert.equal(await page.evaluate(()=>localStorage.getItem('bobby_clock_area')),null);
  await page.close();
  console.log('Daylight, weather opt-in, regional forecast and location removal passed');
}

async function check(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1024, height: 600 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  let lookups = 0;
  const scans = [];
  const sample = { id: 'app-test', title: 'Sample', target:'custom', tools:[], js:'', html:'<p>Sample</p>' };
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname === '/api/apps/image-search') {
      const name = url.searchParams.get('q');
      scans.push(name);
      const meta = { id:25, name, types:['electric'], stats:{ hp:35,attack:55,defense:40,speed:90 } };
      return route.fulfill({ json:{ok:true, images:[{ title:'Pikachu',meta,url:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' }]} });
    }
    if (url.pathname === '/api/music/yt-stream') {
      lookups++;
      return route.fulfill({ json: { ok: true, url: 'test', title: 'One song' } });
    }
    if (url.pathname === '/api/studio/chat') {
      const data = { draftToken:'test', apps:[], updatedApps:[sample], app:sample, touchedAppIds:[sample.id] };
      return route.fulfill({ contentType:'text/event-stream', body:'data: ' + JSON.stringify({type:'done',data}) + '\n\n' });
    }
    if (url.pathname === '/api/studio/review') {
      return route.fulfill({ json: { ok:true, apps:[sample], canUndo:true } });
    }
    return route.fulfill({ json: { ok:true, vault:{}, sessions:[{id:'test',title:'Test',messages:[]}], apps:[], images:[], runs:[], scenarios:[] } });
  });
  await page.addInitScript(() => {
    window.tracks = [];
    window.Audio = class {
      constructor() { window.tracks.push(this); }
      async play() { this.onplay?.(); }
      pause() { this.onpause?.(); }
    };
  });
  await page.goto(origin + '/hud/');
  const send = data => page.evaluate(data => window.postMessage({type:'uiCommand',data}, location.origin), data);
  const choice = name => page.locator('#choiceActions').getByText(name, { exact:true }).click();

  for (const i of [1,2,3,4,5,0]) {
    await page.click('[data-goto="' + i + '"]');
    await page.waitForFunction(n => Math.abs(document.querySelector('[data-page="' + n + '"]').getBoundingClientRect().left) < 1, i);
  }
  await page.click('#lookoutBtn');
  const output = page.locator('.stamp-studio output');
  await page.click('.stamp-board button:first-child');
  assert.equal(await output.textContent(), '10000000');
  await page.getByText('Clear drawing').click();
  assert.equal(await output.textContent(), '00000000');
  await page.getByText('Undo clear').click();
  assert.equal(await output.textContent(), '10000000');
  await page.keyboard.press('Escape');
  await page.click('#momentBtn');
  await choice('Surprise me');
  const first = await page.textContent('#choiceNote');
  await choice('Another idea');
  assert.notEqual(await page.textContent('#choiceNote'), first);
  await choice('Back');
  await choice('Pick a quest');
  await choice('Solar System Slide Deck');
  await choice('Start 10 minutes');
  assert.match(await page.textContent('#momentBtn'), /left/);
  await page.click('#momentBtn');
  await choice('End early');
  await page.click('#momentBtn');
  await choice('Take five');
  assert.match(await page.textContent('#momentBtn'), /left/);
  await page.click('#momentBtn');
  await choice('End early');

  for (const fact of ['blue bikes','blue hats']) await send({ type:'remember_fact',fact });
  await send({type:'forget_fact',fact:'blue'});
  await choice('blue hats');
  await choice('Keep it');
  await choice('blue bikes');
  await choice('Forget this fact');
  await choice('Done');
  await page.reload();
  await page.click('#menuFab');
  await page.click('#memoryBtn');
  assert.equal(await page.textContent('#choiceActions'), 'blue hats');
  await page.click('#choiceClose');

  await send({type:'play_music', query:'example'});
  await page.waitForFunction(() => window.tracks.length === 1);
  await page.click('#mediaDockNextBtn');
  await page.waitForFunction(() => window.tracks.length === 2);
  await page.evaluate(() => window.tracks[0].onended());
  assert.equal(await page.locator('#mediaDock.visible').count(),1);
  await page.evaluate(() => window.tracks[1].onended());
  assert.equal(await page.locator('#mediaDock.visible').count(),0);
  assert.equal(lookups,2);

  await page.click('[data-goto="5"]');
  const scanner = page.frameLocator('.custom-app-frame');
  await scanner.locator('#flipCard').click();
  assert.match(await scanner.locator('#sourceDetail').innerText(), /Base HP is 35/);
  assert.match(await scanner.locator('#cardRule').innerText(), /2.1/);
  await scanner.locator('#flipCard').click();
  assert.equal(await scanner.locator('#cardHp').innerText(), '70');
  await send({type:'app_tool_call',appId:'app-5e873b54',tool:'toggle_shiny',queryOnly:true});
  await scanner.locator('#shinyBtn').click();
  await page.waitForFunction(() => localStorage.getItem('bobby_app_app-5e873b54_shinyMode') === 'true');
  assert.equal(await scanner.locator('body').evaluate(() => {
    try { return Boolean(parent.document); } catch { return false; }
  }), false);
  await page.reload();
  await scanner.locator('#shinyBtn').waitFor();
  assert.equal(await scanner.locator('body').evaluate(() => window.api.load('shinyMode')), true);
  const command = (tool,params) => send({type:'app_tool_call',appId:'app-5e873b54',tool,params});
  const scan = name => command('scan_card',{name});
  await scan('ray quasar');
  await scanner.locator('#cardStatusLine').getByText(/Scanned Rayquaza/i).waitFor();
  assert.equal(scans.at(-1),'rayquaza');
  await scan('nidoran');
  await scanner.getByText('Which one did you mean?').waitFor();
  await command('choose_card',{position:2});
  await scanner.locator('#cardStatusLine').getByText(/Scanned Nidoran/i).waitFor();
  assert.equal(scans.at(-1),'nidoran-m');
  await scan('geng');
  await scanner.getByText('Teach this name').first().click();
  await scanner.getByText('Save shortcut').click();
  await page.waitForFunction(() => localStorage.getItem('bobby_app_app-5e873b54_pronunciations')?.includes('gengar'));
  await page.reload();
  await scanner.locator('#flipCard').waitFor();
  await scan('geng');
  await scanner.locator('#cardStatusLine').getByText(/Scanned Gengar/i).waitFor();
  await scanner.getByText('Teach Bobby',{exact:true}).first().click();
  await scanner.getByText('Forget').click();
  await page.waitForFunction(() => localStorage.getItem('bobby_app_app-5e873b54_pronunciations') === '[]');
  console.log('HUD pages, quiet time, memory, playback and isolated scanner passed');

  await page.setViewportSize({ width:1280,height:720 });
  await page.goto(origin + '/?slide=3');
  await page.click('#studioTopBtn');
  await page.fill('#studioPromptInput','Make a sample');
  await page.click('#studioSendBtn');
  await page.waitForSelector('#reviewDialog[open]');
  await page.click('#reviewDialog [value=install]');
  await page.waitForSelector('#undoStudioBtn');
  await page.click('#qaLabTopBtn');
  await page.waitForSelector('.slide.active[data-index="16"]');
  await page.click('#deckTopBtn');
  await page.waitForSelector('.slide.active[data-index="3"]');
  assert.deepEqual(errors, []);
  console.log('Studio review, workspace switching and lesson return passed');
}

async function checkAlarm(browser, port) {
  const page = await browser.newPage({ viewport: { width: 1024, height: 600 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const activity = [];
  let muted = false;
  const alarm = { id:'early', enabled:true, time:'07:15', label:'School', run_morning_routine:true };
  const cards = { alarms:[alarm], timers:[], homework:[], reminders:[], memories:[] };
  await page.route('**/api/**', route => {
    const req = route.request();
    if (req.url().endsWith('/activity')) activity.push(req.postDataJSON());
    if (req.url().endsWith('/speaker') && req.method() === 'POST') muted = req.postDataJSON().muted;
    return route.fulfill({json:{ok:true, muted}});
  });
  await page.addInitScript(cards => {
    window.EventSource = class {
      constructor() {
        window.sendState = (state,subtitle)=>this.onmessage({data:JSON.stringify({type:'state',data:{state,subtitle}})});
        queueMicrotask(() => this.onmessage({data:JSON.stringify({ type:'init', data:{ state:'IDLE', cards } })}));
      }
    };
  }, cards);
  await page.clock.install({time:new Date(2026, 11, 12, 7, 15, 0)});
  await page.goto('http://localhost:' + port + '/device/');
  const stop = page.locator('#ringStopBtn');
  await stop.waitFor();
  assert(await page.isVisible('#ringDismissBtn'));
  await stop.click();
  await page.clock.fastForward(1000);
  assert(!await page.isVisible('#morningOverlay.active'));
  assert(activity.some(e=>e.control==='ringStopBtn'));
  await page.evaluate(()=>window.sendState('LISTENING','follow:choose:10'));
  assert.equal(await page.locator('#bobbyHaloLabel').innerText(),'Say a name or number');
  assert(!await page.isVisible('#voiceOverlay.open'));
  await page.evaluate(()=>window.sendState('IDLE',''));
  await page.reload();
  await page.clock.fastForward(2000);
  assert(!await stop.isVisible());
  const testRing = () => page.locator('[data-test-alarm="early"]').evaluate(el => el.click());
  await testRing();
  await page.getByText('Mute Pi', {exact:true}).click();
  await page.getByText('Unmute Pi', {exact:true}).waitFor();
  assert(muted && !await stop.isVisible());
  await page.click('#speakerBtn');
  await page.getByText('Mute Pi', {exact:true}).waitFor();
  assert(!muted);
  await testRing();
  assert(await stop.isVisible());
  await page.clock.fastForward(61000);
  assert(!await stop.isVisible());
  assert.deepEqual(errors, []);
  await page.close();
  const family = await browser.newPage();
  await family.route('**/api/family/activity',route=>route.fulfill({json:{rows:[{
    ts:'2026-01-01T07:00:00',event:'transcript',text:'<b>scan</b>',session:'a',turn:'1'
  }]}}));
  await family.goto('http://localhost:'+port+'/activity.html');
  await family.fill('#password','example');
  await family.getByText('View day').click();
  await family.locator('#timeline summary').click();
  assert.equal(await family.locator('article span b').count(),0);
  assert.equal(await family.inputValue('#password'),'');
  await family.click('#lock');
  assert.equal(await family.locator('article').count(),0);
  await family.close();
  console.log('Alarm stop, restart suppression, speaker control and timeout passed');
}

(async () => {
  const app = express();
  app.use('/device',express.static('pi/hud'));
  app.use(express.static('public'));
  app.get('/hud/noto-emoji.woff2', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    next();
  });
  app.use('/hud',express.static('pi/hud'));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let browser;
  try {
    browser = await chromium.launch({ args:['--mute-audio'] });
    await checkVoiceLab(browser,"http://127.0.0.1:"+server.address().port);
    await checkTravel(browser, server.address().port);
    await checkAlarm(browser, server.address().port);
    await checkClock(browser,'http://127.0.0.1:' + server.address().port);
    await check(browser,'http://127.0.0.1:' + server.address().port);
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
