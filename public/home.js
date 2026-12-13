(() => {
  const $ = id => document.getElementById(id);
  const labels = ['Membership', 'Cloud project', 'Consent', 'Connect', 'Bedroom'];
  const notice = message => $('notice').textContent = message;
  let step=0, session, binding, expiry, version=0;
  const action = fn => async event => {
    event?.preventDefault();
    notice('');
    const button = event?.currentTarget;
    if (button?.tagName==='BUTTON') button.disabled=true;
    try { await fn(); }
    catch(e) { notice(e.message); }
    finally { if (button?.tagName==='BUTTON' && (button.id!=='disconnect'||session)) button.disabled=false; }
  };
  for (const a of document.querySelectorAll('a[href^="https:"]')) {
    a.target='_blank';
    a.rel='noopener noreferrer';
  }
  async function api(op, fields={}) {
    const r = await fetch('/api/home',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({op,session,...fields})});
    const data=await r.json().catch(()=>({}));
    if (data.code==='HOME_ADVANCED_REQUIRED' && session && step===4 && op!=='devices') {
      resetDevices();
      if (op==='homes') $('controls').hidden=true;
      $('membershipHelp').hidden=$('retryHomes').hidden=false;
    }
    if (!r.ok) throw Object.assign(Error(data.error || 'Connection failed. Open Mission Control on this laptop.'),{code:data.code});
    return data;
  }
  function show(index) {
    step=index;
    $('membershipHelp').hidden=$('retryHomes').hidden=true;
    try { localStorage.setItem('homeGuideStep',String(index)); } catch {}
    notice('');
    document.querySelectorAll('article').forEach((el,i)=>el.hidden=i!==index);
    [...$('steps').children].forEach((el,i)=>{
      if (i===index) el.setAttribute('aria-current','step');
      else el.removeAttribute('aria-current');
    });
    $('progress').textContent='Step '+(index+1)+' of 5';
    document.querySelector('progress').value=index+1;
    $('back').hidden=!index;
    $('next').hidden=index===4;
    $('next').textContent=['I have Advanced →','API enabled →','Consent ready →','Review devices →'][index]||'';
    if(index===4 && session) action(loadHomes)();
    if(index===4 && !session) $('locked').hidden=false;
  }
  labels.forEach((name,i)=>{
    const b=document.createElement('button');
    b.textContent='0'+(i+1)+'   '+name;
    b.onclick=()=>show(i);
    $('steps').append(b);
  });
  $('next').onclick=()=>show(Math.min(4,step+1));
  $('back').onclick=()=>show(Math.max(0,step-1));
  $('copy').onclick=action(async()=>{
    await navigator.clipboard.writeText($('uri').textContent);
    $('copy').textContent='Copied';
  });
  function lock(){
    clearTimeout(expiry);
    if(session) api('lock').catch(()=>{});
    session=binding=null;
    version++;
    $('json').value=$('password').value='';
    for (const key of ['homes','devices','climate','saved','states']) $(key).replaceChildren();
    $('lock').hidden=$('credentials').hidden=$('controls').hidden=$('power').hidden=true;
    $('unlock').hidden=$('locked').hidden=false;
    $('disconnect').disabled=true;
    $('prompt').textContent='Unlock parent controls';
    show(3);
  }
  $('lock').onclick=lock;
  window.addEventListener('pagehide',()=>{if(session) lock();});
  $('unlock').onsubmit=action(async()=>{
    const password=$('password').value;
    $('password').value='';
    const data=await api('unlock',{password});
    session=data.session;
    binding=data.binding;
    expiry=setTimeout(lock,590000);
    $('lock').hidden=$('credentials').hidden=$('disconnect').disabled=false;
    $('unlock').hidden=true;
    $('prompt').textContent='Parent controls unlocked';
    $('connect').textContent=data.configured?'Sign in again ↗':'Sign in with Google ↗';
    if(data.configured) $('clientNote').textContent='Leave the file empty to reuse your saved client.';
    if(data.connected) show(4);
  });
  $('connect').onclick=action(async()=>{
    const file=$('json').files[0];
    let client;
    if (file) {
      if (file.size>24000) throw Error('Choose the small OAuth web client JSON from Google.');
      try {client=JSON.parse(await file.text());} catch {throw Error('Invalid JSON file.');}
      $('json').value='';
    }
    notice('Finish signing in through the Google window, then return here.');
    await api('connect',{client});
    binding=null;
    show(4);
  });
  $('disconnect').onclick=action(async()=>{
    if (!confirm('Remove the Google connection and saved bedroom selection from this laptop?')) return;
    await api('disconnect');
    lock();
    notice('Local connection removed. Revoke access at Google connections below.');
  });
  function item(parent, label, tag='div') {
    const row=document.createElement(tag);
    row.className='item';
    row.textContent=label;
    $(parent).append(row);
    return row;
  }
  function resetDevices(){
    $('power').hidden=true;
    $('bind').disabled=$('refresh').disabled=true;
    for(const key of ['devices','climate','states','saved']) $(key).replaceChildren();
  }
  $('retryHomes').onclick=action(()=>$('controls').hidden ? loadHomes() : devices(false));
  async function loadHomes(){
    const id=++version;
    resetDevices();
    $('controls').hidden=true;
    $('locked').hidden=true;
    $('membershipHelp').hidden=$('retryHomes').hidden=true;
    notice('Looking for homes…');
    let homes;
    try {
      ({homes}=await api('homes'));
      if (!homes.length) throw Error('No available homes. Check your membership and Google account.');
    } catch(e) {
      if (id!==version || step!==4) return;
      $('retryHomes').hidden=false;
      throw e;
    }
    if (id!==version || step!==4) return;
    $('homes').replaceChildren(...homes.map(h=>new Option(h.name,h.id)));
    if (homes.some(h=>h.id===binding?.structureId)) $('homes').value=binding.structureId;
    $('controls').hidden=false;
    await devices(!binding);
  }
  function saved(){
    const chosen=binding?.structureId===$('homes').value ? binding.devices : [];
    $('power').hidden=!chosen.length;
    $('saved').textContent=chosen.map(d=>d.displayName).join(' · ');
    return chosen;
  }
  async function devices(findAccessible=false){
    const id=++version;
    const picker=$('homes');
    const start=picker.selectedIndex;
    resetDevices();
    $('membershipHelp').hidden=$('retryHomes').hidden=true;
    notice('Reading devices…');
    let data;
    // Only skip an ineligible home during first discovery. Never redirect a saved
    // binding, an explicit selection or a command to a different home.
    const count=findAccessible ? picker.options.length : 1;
    for(let i=0;i<count;i++){
      const option=picker.options[(start+i)%picker.options.length];
      try {
        data=await api('devices',{structureId:option.value});
        if(id!==version || step!==4) return;
        picker.value=option.value;
        break;
      } catch(error) {
        if(id!==version || step!==4) return;
        if(error.code!=='HOME_ADVANCED_REQUIRED') throw error;
      }
    }
    if(!data){
      $('retryHomes').hidden=false;
      $('membershipHelp').hidden=picker.options.length>1 && !findAccessible;
      notice(picker.options.length>1 && !findAccessible ?
        'Google couldn’t verify Advanced for this home. Choose another home above.' :
        'Google couldn’t verify Advanced for any available home.');
      return;
    }
    const chosen=saved();
    $('bind').disabled=!data.lights.length;
    $('refresh').disabled=!data.climate.length && !chosen.length;
    for (const d of data.lights) {
      const label=item('devices',[d.room,d.name].filter(Boolean).join(' · '),'label');
      const box=document.createElement('input');
      box.type='checkbox';box.value=d.id;box.checked=chosen.some(s=>s.id===d.id);
      label.prepend(box);
    }
    if (!data.lights.length) item('devices','No individual lights with on/off control found. Check how Google identifies your switches.');
    for(const d of data.climate) item('climate',[d.room,d.name].filter(Boolean).join(' · '));
    if (!data.climate.length) item('climate','No supported thermostats or temperature sensors found.');
    notice(picker.selectedIndex!==start ? 'Showing the first home with verified Advanced access. Review the room before saving.' : '');
  }
  $('homes').onchange=action(()=>devices(false));
  $('bind').onclick=action(async()=>{
    const structureId=$('homes').value;
    const ids=[...document.querySelectorAll('#devices input:checked')].map(el=>el.value);
    const result=await api('bind',{structureId,ids});
    if (!session || structureId!==$('homes').value) return;
    binding=result.binding;
    saved();
    $('refresh').disabled=false;
    notice('Bedroom lights saved. No devices changed.');
  });
  async function states(){
    const id=version;
    const result=await api('states',{structureId:$('homes').value});
    if(id!==version) return;
    $('states').replaceChildren();
    for (const d of result.states) {
      const row=item('states',d.name+' · '+(d.connectivity||'Status unavailable'));
      const fields=document.createElement('div');
      for(const [name,trait] of Object.entries(d.traits)) {
        const line=document.createElement('p');
        const state=trait.state || trait.states || {};
        const details=[];
        for(const [key,value] of Object.entries(state)) {
          if (typeof value==='boolean') details.push(value ? 'On' : 'Off');
          else if (typeof value==='number' || typeof value==='string') {
            const title=key.replace(/([A-Z])/g,' $1').trim();
            details.push(title.charAt(0).toUpperCase()+title.slice(1)+' · '+value);
          }
        }
        line.textContent=details.join(' · ')||'No reported reading';
        fields.append(line);
      }
      row.append(fields);
    }
    if(!result.states.length) item('states','No current readings available.');
  }
  $('refresh').onclick=action(states);
  for (const b of document.querySelectorAll('[data-power]')) b.onclick=action(async()=>{
    const chosen=saved(), power=b.dataset.power;
    if (!chosen.length || !confirm('Turn '+power+' only these lights?\n'+chosen.map(d=>d.displayName).join('\n'))) return;
    await api('power',{structureId:binding.structureId,power,ids:chosen.map(d=>d.id),confirm:true});
    notice('Request sent. Check the reported states below.');
    await states();
  });
  let initial=0;
  try {initial=Number(localStorage.getItem('homeGuideStep'));} catch {}
  show(Number.isInteger(initial) && initial>=0 && initial<=4 ? Math.min(initial,3) : 0);
  action(async()=>{
    const data=await api('status');
    $('uri').textContent=data.callback;
    $('prompt').textContent=data.registered?'Unlock parent controls':'Create a parent passphrase';
  })();
})();
