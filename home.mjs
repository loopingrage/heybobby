// Parent-only provisioning. Only the isolated Pi controller receives a renewable grant.
import {randomBytes, createHash, scryptSync, timingSafeEqual} from 'node:crypto';
import {createServer} from 'node:http';
import {readFileSync, writeFileSync, mkdirSync, existsSync, renameSync, unlinkSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {provision,identity} from './home/provision.mjs';

const root = join(homedir(), '.config', 'bobby-parent');
const callback = 'http://127.0.0.1:8989/oauth/callback';
const scope = 'https://www.googleapis.com/auth/home.platform.v2';
const random = () => randomBytes(32).toString('base64url');
const read = name => JSON.parse(readFileSync(join(root, name), 'utf8'));
function save(name, data) {
  const tmp = join(root, random());
  writeFileSync(tmp, JSON.stringify(data), {mode:0o600,flag:'wx'});
  renameSync(tmp, join(root, name));
}

async function authorize(client, same) {
  if (!client.redirect_uris?.includes(callback)) throw Error('Register '+callback+' in the web client.');
  const state = random(), verifier = random();
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id:client.client_id, redirect_uri:callback, scope, response_type:'code',
    access_type:'offline', prompt:'consent', state, code_challenge_method:'S256',
    code_challenge:createHash('sha256').update(verifier).digest('base64url')
  });
  const code = await new Promise((resolve,reject) => {
    const finish = (err, result) => {
      clearTimeout(timeout);
      server.close();
      if (err) reject(err); else resolve(result);
    };
    const server = createServer((req,res) => {
      const u = new URL(req.url, callback);
      if (req.method!=='GET' || req.headers.host!=='127.0.0.1:8989' ||
          u.pathname!=='/oauth/callback' || u.searchParams.get('state')!==state) {
        res.writeHead(403).end(); return;
      }
      const code = u.searchParams.get('code');
      const nonce=random();
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
        'Referrer-Policy':'no-referrer','Content-Security-Policy':
          `default-src 'none'; frame-ancestors 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'`});
      res.end(`<!doctype html><html lang="en"><meta charset="utf-8">
        <title>Google Home · Mission Control</title>
        <script nonce="${nonce}">history.replaceState(null,'','/oauth/complete')</script>
        <style nonce="${nonce}">body{margin:12vh auto;padding:2rem;max-width:32rem;background:#0a141c;color:#eff5f5;font:18px/1.5 system-ui}small{color:#90e3cd}</style>
        <small>BOBBY · GOOGLE HOME</small>
        <h1>${code ? 'Google sent your sign-in back to Bobby.' : 'Sign-in cancelled.'}</h1>
        <p>Close this tab and return to the Google Home page in Mission Control.
        ${code ? 'That page will show whether Google has granted access to your devices.' : 'You can try again there.'}</p></html>`);
      finish(code ? null : Error('Authorization cancelled.'),code);
    });
    const timeout = setTimeout(()=>finish(Error('Sign-in timed out.')),180000);
    server.once('error',()=>finish(Error('Loopback port 8989 unavailable.')));
    server.listen(8989,'127.0.0.1',()=>execFile(process.platform==='darwin'?'open':'xdg-open',
      [String(url)],err=>{if(err) finish(Error('Could not launch the browser.'));}));
  });
  return exchange(client,{code,code_verifier:verifier,redirect_uri:callback,grant_type:'authorization_code'},same);
}

async function exchange(client, fields, same) {
  const res = await fetch('https://oauth2.googleapis.com/token',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
    body:new URLSearchParams({client_id:client.client_id,client_secret:client.client_secret,...fields})
  });
  if (!res.ok) throw Error('Google authorization failed. Check the web client and run connect again.');
  const tokens = await res.json();
  if (!tokens.access_token || (fields.code && !tokens.refresh_token)) throw Error('Offline authorization missing.');
  same();
  if (tokens.refresh_token) save('grant.json',{refresh_token:tokens.refresh_token});
  return tokens.access_token;
}

class AdvancedRequired extends Error {
  constructor() {
    super('Google requires an active Google Home Premium Advanced subscription.');
  }
}

const methods = new Set(['list_homes','list_home_resources','list_home_states','run_home_actions']);
export async function call(token, name, args={}) {
  if (!methods.has(name)) throw Error('Unsupported home operation.');
  const response = await fetch('https://home.googleapis.com/mcp', {
    method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
    headers:{Authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})
  });
  if (!response.ok) throw Error('Google Home HTTP '+response.status+'. Check access, plan and consent.');
  const raw = await response.text();
  const messages = raw.trim().startsWith('{') ? [raw] : raw.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5));
  const reply = messages.map(m=>JSON.parse(m)).find(m=>m.id===1);
  const result = reply?.result;
  if (!result || result.isError) {
    // Match known service errors locally. Never echo arbitrary device or account data.
    const reasons = [reply?.error?.message, ...(result?.content||[]).map(c=>c.text)];
    if (reasons.some(text=>typeof text==='string' && /Home Premium Advanced subscription/i.test(text))) {
      throw new AdvancedRequired();
    }
    const operation = {list_homes:'list homes',list_home_resources:'list devices',
      list_home_states:'read device states',run_home_actions:'confirm the device command'}[name];
    throw Error('Google Home couldn’t '+operation+'. Check access for the selected account and home.');
  }
  if (result.structuredContent) return result.structuredContent;
  return JSON.parse(result.content.find(c=>c.type==='text').text);
}

export function lights(resources) {
  return resources.filter(r=>r.id && !r.isPart && /light/i.test(r.type) && !/group|automation|scene/i.test(r.type) &&
    r.supportedTraits?.some(t=>/(^|[./])OnOff(Trait)?$/.test(t)));
}
export function lightRequest(binding, resources, power) {
  if (!['on','off'].includes(power) || !binding.structureId || !binding.devices?.length)
    throw Error('Select bedroom lights first.');
  const eligible = lights(resources);
  const homeActionRequests = binding.devices.map(({id,type,displayName,parentIds})=>{
    const device = eligible.find(r=>r.id===id && r.type===type && r.displayName===displayName);
    if (!device || JSON.stringify(device.parentIds)!==JSON.stringify(parentIds))
      throw Error('Device changed. Check the room and bind again.');
    return {id,type,command:power==='on'?'OnOff.On':'OnOff.Off'};
  });
  return {structureId:binding.structureId,homeActionRequests};
}

const exists = name => existsSync(join(root,name));
const sessionTTL = 10*60*1000;
let active, waitUntil = 0;
function unlock(password) {
  if (Date.now()<waitUntil || typeof password!=='string' || password.length<8 || password.length>256)
    throw Error('Use at least eight characters. Wait a moment before retrying.');
  waitUntil = Date.now()+1500;
  mkdirSync(root,{recursive:true,mode:0o700});
  const current = exists('parent.json') ? read('parent.json') : {salt:random()};
  const hash = scryptSync(password,current.salt,32);
  if (current.hash && !timingSafeEqual(hash,Buffer.from(current.hash,'hex')))
    throw Error('Incorrect passphrase.');
  if (!current.hash) save('parent.json',{salt:current.salt,hash:hash.toString('hex')});
  active = {id:random(),expires:Date.now()+sessionTTL};
  return active.id;
}
async function inventory(token,structureId) {
  const resources=[];
  let pageToken;
  do {
    const page=await call(token,'list_home_resources',{structureId,view:'VIEW_SUMMARY',pageToken});
    resources.push(...(page.resources||[]));
    pageToken=page.nextPageToken;
    if (resources.length>5000) throw Error('Too many resources in one home.');
  } while (pageToken);
  return resources;
}

export function fanCandidates(resources){
  return resources.filter(r=>r.id && !r.isPart && r.type==='ThermostatDevice' &&
    r.supportedTraits?.includes('ThermostatFanControl'));
}

export function summarized(resources) {
  const rooms=resources.filter(r=>r.type==='Room' && r.id).map(r=>({id:r.id,name:r.displayName}))
    .sort((a,b)=>a.name.localeCompare(b.name));
  const describe=r=>{
    const parents=rooms.filter(x=>r.parentIds?.includes(x.id));
    return {id:r.id,name:r.displayName,type:r.type,roomId:parents.length===1?parents[0].id:null,
      room:parents.map(x=>x.name).join(' / ') || (r.parentIds||[]).map(id=>resources.find(p=>p.id===id)?.displayName).filter(Boolean).join(' / ')};
  };
  return {rooms,lights:lights(resources).map(describe),fans:fanCandidates(resources).map(describe),
    climate:resources.filter(r=>r.supportedTraits?.some(t=>/Thermostat|TemperatureMeasurement/.test(t))).map(describe)};
}

export function roomPermissions(resources,structureId,{roomId,inside,outside}) {
  const {rooms,lights:lamps,fans}=summarized(resources);
  if(!rooms.some(r=>r.id===roomId)) throw Error('Choose the child’s room.');
  if(!Array.isArray(inside)||!Array.isArray(outside)||inside.length+outside.length>12 ||
      new Set([...inside,...outside]).size!==inside.length+outside.length) throw Error('Choose up to twelve separate devices.');
  const binding={structureId,roomId,devices:[],outside:[]};
  for(const id of [...inside,...outside]) {
    const item=[...lamps,...fans].find(d=>d.id===id);
    if(!item?.roomId || (item.roomId===roomId)!==inside.includes(id)) throw Error('Room changed. Review access again.');
    const {type,displayName,parentIds}=resources.find(r=>r.id===id);
    const device={type,id,displayName,parentIds};
    if(fans.some(f=>f.id===id)){
      if(binding.fan) throw Error('Choose one fan for the voice command.');
      binding.fan=device;
    } else if(inside.includes(id)) binding.devices.push(device);
    else {
      const key=name=>name.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim().replaceAll(' ','_');
      const alias=key(item.room);
      if(!alias || alias.length>40 || ['my','my_bedroom','bedroom','all','the'].includes(alias) ||
         rooms.filter(r=>key(r.name)===alias).length!==1) throw Error('Give this outside room a unique, speakable name in Google Home.');
      binding.outside.push({...device,alias});
    }
  }
  return binding;
}

export async function installControls(ssh,binding,same){
  const {structureId,devices:lights,fan,outside}=binding;
  if(!lights.length && !fan && !outside.length) {
    await removeControls(ssh,same);
    save('bedroom.json',binding);
    return {binding,removed:true};
  }
  const {client_id,client_secret}=read('client.json').web;
  const config={structureId,lights,fan,outside,auth:{client_id,client_secret,refresh_token:read('grant.json').refresh_token}};
  const result=await provision(ssh,read('pi-host.json').pin,config,same);
  save('voice.json',{structureId});
  save('bedroom.json',binding);
  return {ready:result.ready,binding};
}

async function removeControls(ssh,same){
  if(!exists('voice.json')) return;
  await provision(ssh,read('pi-host.json').pin,null,same);
  unlinkSync(join(root,'voice.json'));
}
export async function handle(req,res,ssh) {
  const host=req.headers.host;
  res.set('Cache-Control','no-store');
  if (!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
      !/^(localhost|127\.0\.0\.1):\d+$/.test(host) || req.headers.origin!=='http://'+host ||
      !req.is('application/json') || !req.body) return res.sendStatus(403);
  const {op,session,password,client,structureId,ids}=req.body;
  try {
    if (op==='status') return res.json({registered:exists('parent.json'),callback});
    if (op==='unlock') return res.json({session:unlock(password),connected:exists('grant.json'),
      configured:exists('client.json'),binding:exists('bedroom.json')?read('bedroom.json'):null});
    if (!active || session!==active.id || active.expires<=Date.now()) return res.status(403).json({error:'Unlock the parent controls again.'});
    const same = () => {
      if (active?.id!==session || active.expires<=Date.now()) throw Error('Session expired.');
    };
    if (op==='lock') { active=null; return res.json({ok:true}); }
    if (op==='piIdentity') return res.json(exists('pi-host.json')?{paired:true}:await identity(ssh));
    if (op==='disableVoice') {await removeControls(ssh,same);return res.json({ok:true});}
    if (op==='disconnect') {
      await removeControls(ssh,same);
      for (const file of ['client.json','grant.json','bedroom.json']) if (exists(file)) unlinkSync(join(root,file));
      active=null;
      return res.json({ok:true});
    }
    if (op==='connect') {
      const web=client?.web || (!client && exists('client.json') && read('client.json').web);
      if (!web?.client_id?.endsWith('.apps.googleusercontent.com') || typeof web.client_secret!=='string' ||
          !Array.isArray(web.redirect_uris) || !web.redirect_uris.includes(callback))
        throw Error('Choose the Web application JSON with the exact redirect URI shown.');
      await authorize(web, same);
      same();
      save('client.json',{web:{client_id:web.client_id,client_secret:web.client_secret,redirect_uris:[callback]}});
      if (!exists('voice.json') && exists('bedroom.json')) unlinkSync(join(root,'bedroom.json'));
      return res.json({ok:true,binding:exists('bedroom.json')?read('bedroom.json'):null});
    }
    if (!exists('client.json') || !exists('grant.json')) throw Error('Connect your Google account first.');
    const token=await exchange(read('client.json').web,{refresh_token:read('grant.json').refresh_token,grant_type:'refresh_token'},same);
    same();
    if (op==='homes') {
      const data=await call(token,'list_homes');
      return res.json({homes:(data.structures||[]).map(h=>({id:h.structureId,name:h.displayName}))});
    }
    if (!structureId || typeof structureId!=='string') throw Error('Choose a home.');
    const resources=await inventory(token,structureId);
    same();
    const summary=summarized(resources);
    if (op==='devices') {
      const voice=exists('voice.json')?read('voice.json'):null;
      return res.json({...summary,voiceEnabled:!!voice});
    }
    if (op==='installVoice') {
      const selected=roomPermissions(resources,structureId,req.body);
      if (!exists('pi-host.json')) {
        const current=await identity(ssh);
        same();
        if(current.pin!==req.body.pin) throw Error('Confirm the Pi identity first.');
        save('pi-host.json',{pin:current.pin});
      }
      return res.json(await installControls(ssh,selected,same));
    }
    if (op==='bind') {
      if(exists('voice.json')) throw Error('Use Save to Pi to change active permissions.');
      const binding=roomPermissions(resources,structureId,req.body);
      if(!binding.devices.length) throw Error('Select a light in the child’s room to test.');
      save('bedroom.json',binding);
      return res.json({ok:true,binding});
    }
    const binding=exists('bedroom.json')?read('bedroom.json'):null;
    const allowed=binding?.structureId===structureId?binding.devices:[];
    if (op==='power') {
      if (!allowed.length || req.body.confirm!==true || JSON.stringify(ids)!==JSON.stringify(allowed.map(d=>d.id)))
        throw Error('Review the saved bedroom lights first.');
      await call(token,'run_home_actions',lightRequest(binding,resources,req.body.power));
      return res.json({ok:true});
    }
    if (op==='states') {
      const resourceIds=[...allowed,...summary.climate].map(r=>r.id);
      if (!resourceIds.length) return res.json({states:[]});
      const data=await call(token,'list_home_states',{structureId,filter:{resourceIds},freshness:'DEFAULT'});
      return res.json({states:(data.states||[]).filter(s=>resourceIds.includes(s.id)).map(s=>({
        name:s.displayName,connectivity:s.resourceConnectivityState,
        traits:Object.fromEntries(Object.entries(s.traits||{}).filter(([k])=>/^(OnOff|TemperatureMeasurement|Thermostat)$/.test(k)))
      }))});
    }
    return res.sendStatus(400);
  } catch(e) {
    if (e instanceof AdvancedRequired)
      return res.status(403).json({code:'HOME_ADVANCED_REQUIRED',error:e.message});
    const msg = e.constructor===Error && !e.code ? e.message : 'Unable to complete setup. Check the account and client file.';
    return res.status(400).json({error:msg});
  }
}
