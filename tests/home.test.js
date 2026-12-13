const {test}=require('node:test');
const assert=require('node:assert/strict');

test('Home binds only individual lights and rejects moved devices, duplicate commands and unknown tools', async()=>{
  const {summarized,lightRequest,call}=await import('../home.mjs');
  const lamp={id:'one',type:'OnOffLight',supportedTraits:['OnOff'],displayName:'Reading',parentIds:['room']};
  const other={...lamp,id:'two'};
  const resources=[{id:'room',displayName:'Bedroom'}, lamp, other, {...lamp,id:'fan',type:'Fan'},
    {...lamp,id:'nest',type:'Thermostat',supportedTraits:['Thermostat']}, {...lamp,id:'part',isPart:true}];
  const summary=summarized(resources);
  assert.deepEqual(summary.lights.map(l=>l.id),['one','two']);
  assert.equal(summary.lights[0].room,'Bedroom');
  assert.deepEqual(summary.climate.map(c=>c.id),['nest']);
  const binding={structureId:'home',devices:[lamp]};
  assert.deepEqual(lightRequest(binding,resources,'off').homeActionRequests,
    [{id:'one',type:'OnOffLight',command:'OnOff.Off'}]);
  assert.throws(()=>lightRequest(binding,[{...lamp,parentIds:['kitchen']}],'on'));
  assert.throws(()=>lightRequest(binding,resources,'unlock'));
  assert.throws(()=>lightRequest({...binding,devices:[resources[3]]},resources,'on'));
  await assert.rejects(call('unused','save_automation'));
});

test('Parent route blocks non-local callers and unauthorized commands',async()=>{
  const {handle}=await import('../home.mjs');
  const res={set(){},sendStatus(n){this.code=n;},status(n){this.code=n;return this;},json(out){this.out=out;}};
  const req={socket:{remoteAddress:'127.0.0.1'},headers:{host:'localhost:4321',origin:'https://example.org'},body:{op:'status'},is:()=>true};
  await handle(req,res);
  assert.equal(res.code,403);
  req.headers.origin='http://localhost:4321';
  req.body.op='power';
  await handle(req,res);
  assert.equal(res.code,403);
  assert.match(res.out.error,/Unlock/);
});

test('Google Home recognizes a subscription denial inside HTTP 200 without echoing provider data',async t=>{
  const {call}=await import('../home.mjs');
  const text='At least one Home Premium Advanced subscription is required.';
  let message;
  t.mock.method(global,'fetch',async()=>Response.json({jsonrpc:'2.0',id:1,...message}));
  for(const response of [{result:{isError:true,content:[{type:'text',text}]}},{error:{message:text}}]){
    message=response;
    await assert.rejects(call('unused','list_homes'),/Home Premium Advanced/);
  }
  message={result:{isError:true,content:[{type:'text',text:'private account info'}]}};
  await assert.rejects(call('unused','list_homes'),e=>/list homes/.test(e.message) && !e.message.includes('private'));
});

test('room grants are explicit and expire when devices move', async()=>{
  const {roomPermissions}=await import('../home.mjs');
  const lamp={id:'one',type:'OnOffLight',supportedTraits:['OnOff'],displayName:'Reading',parentIds:['a']};
  const resources=[{id:'a',type:'Room',displayName:'Study'},{id:'b',type:'Room',displayName:'Front Hall'},
    lamp,{...lamp,id:'two',parentIds:['b']}];
  const bind=(inside,outside)=>roomPermissions(resources,'demo',{roomId:'a',inside,outside});
  assert.deepEqual(bind([],[]).devices,[]);
  assert.deepEqual(bind(['one'],[]).outside,[]);
  assert.equal(bind([],['two']).outside[0].alias,'front_hall');
  assert.throws(()=>bind(['two'],[]));
  assert.throws(()=>bind([],['one']));
  assert.throws(()=>bind([],['unknown']));
  lamp.parentIds=['b'];
  assert.throws(()=>bind(['one'],[]));
});
