const assert=require('node:assert/strict');
const express=require('express');
const {once}=require('events');
const {chromium}=require('playwright');
(async()=>{
  const app=express();
  app.use(express.static('public'));
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  const browser=await chromium.launch();
  try {
    const page=await browser.newPage({viewport:{width:1160,height:920}});
    const errors=[];
    const requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    const lamp={name:'Reading lamp',id:'d1',room:'Bedroom',roomId:'r1'};
    const mock={
      status:{registered:false,callback:'http://127.0.0.1:8989/oauth/callback'},
      unlock:{session:'fake'},connect:{ok:true},homes:{homes:[{id:'other',name:'Other home'},{id:'demo',name:'Demo home'}]},
      piIdentity:{paired:true},installVoice:{ready:true,binding:{structureId:'demo',roomId:'r1',devices:[lamp],fan:{id:'f'}}},
      devices:{rooms:[{id:'r1',name:'Bedroom'},{id:'r2',name:'Hall'}],
        fans:[{id:'f',name:'Thermostat',room:'Hall',roomId:'r2'}],
        lights:[lamp,{id:'extra',name:'Overhead',room:'Hall',roomId:'r2'}],climate:[{name:'Hall thermostat'}]},
      bind:{binding:{structureId:'demo',devices:[{displayName:lamp.name,id:lamp.id}]}},
      power:{ok:true},states:{states:[{name:lamp.name,traits:{OnOff:{states:{onOff:true}}}}]},lock:{ok:true}
    };
    await page.route('**/api/home',r=>{
      const message=r.request().postDataJSON();
      requests.push(message.op);
      if(message.op==='installVoice'){
        assert.deepEqual(message.inside,['d1']);
        assert.deepEqual(message.outside,['f']);
        assert.equal(message.roomId,'r1');
      }
      if (message.op==='homes' && requests.filter(op=>op==='homes').length===1)
        return r.fulfill({status:403,json:{code:'HOME_ADVANCED_REQUIRED',error:'Advanced required.'}});
      if(message.op==='devices' && message.structureId==='other')
        return r.fulfill({status:403,json:{code:'HOME_ADVANCED_REQUIRED',error:'Advanced required.'}});
      return r.fulfill({json:mock[message.op]});
    });
    await page.goto('http://127.0.0.1:'+server.address().port+'/home.html');
    if(process.env.BOBBY_PREVIEW) await page.screenshot({path:'logs/home-preview.png',fullPage:true});
    for(let i=0;i<3;i++) await page.click('#next');
    await page.fill('#password','test-fixture');
    await page.click('#unlock button');
    await page.setInputFiles('#json',{name:'fixture.json',mimeType:'application/json',buffer:Buffer.from('{}')});
    await page.click('#connect');
    await page.waitForSelector('#membershipHelp');
    assert.equal(await page.isVisible('#controls'),false);
    await page.click('#retryHomes');
    await page.selectOption('#room','r1');
    assert.equal(await page.inputValue('#homes'),'demo');
    assert(!requests.includes('bind'));
    await page.selectOption('#homes','other');
    await page.getByText(/Choose another home above/).waitFor();
    assert(await page.isVisible('#homes'));
    await page.click('#retryHomes');
    await page.getByText(/Choose another home above/).waitFor();
    assert.equal(await page.inputValue('#homes'),'other');
    assert.equal(await page.locator('#devices input').count(),0);
    await page.selectOption('#homes','demo');
    await page.selectOption('#room','r1');
    assert.equal(await page.locator('.grant input:checked').count(),0);
    await page.check('#devices input');
    await page.selectOption('#room','r2');
    assert.equal(await page.locator('.grant input:checked').count(),0);
    await page.selectOption('#room','r1');
    await page.check('#devices input');
    assert.equal(await page.isVisible('#membershipHelp'),false);
    assert.equal(requests.filter(op=>op==='connect').length,1);
    await page.click('#bind');
    await page.waitForSelector('#power button');
    assert(!requests.includes('power'));
    page.once('dialog',d=>d.dismiss());
    await page.click('#power [data-power=off]');
    assert(!requests.includes('power'));
    page.once('dialog',d=>d.accept());
    await page.click('#power [data-power=on]');
    await page.waitForSelector('#states .item',{state:'attached'});
    await page.check('#outside input[data-kind=Fan]');
    if(process.env.BOBBY_PREVIEW) await page.screenshot({path:'logs/rooms.jpg',fullPage:true});
    page.once('dialog',d=>d.accept());
    await page.click('#installVoice');
    await page.getByText(/Pi connected/).waitFor({timeout:4000});
    assert(requests.includes('installVoice'));
    assert.equal(requests.filter(x=>x==='power').length,1);
    await page.click('#lock');
    assert.equal(await page.textContent('#devices'),'');
    await page.setViewportSize({width:375,height:812});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.deepEqual(errors,[]);
    console.log('Parent onboarding, mock discovery, binding, confirmation, lock and mobile layout passed');
  } finally {await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
