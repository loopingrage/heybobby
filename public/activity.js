function summarize(rows) {
  const use = rows.filter(r=>['tap','change','submit','wake','mic','text','ring_command','transcript'].includes(r.event));
  let seconds=0;
  use.forEach((r,i)=>{
    const gap=(Date.parse(use[i+1]?.ts)-Date.parse(r.ts))/1000;
    seconds += gap>=0 && gap<=30 ? gap : 5;
  });
  // Count turns that actually yielded speech, excluding idle listening windows.
  const starts=new Map();
  const intervals=new Map();
  for (const r of rows) {
    if (!r.turn) continue;
    const t=Date.parse(r.ts);
    if (['wake','mic','follow_up'].includes(r.event)) starts.set(r.turn,t);
    if (r.event==='transcript' && r.text && starts.has(r.turn)) {
      intervals.set(r.turn,[starts.get(r.turn),t]);
    }
    if (['speech','end','confirmed','reply','builtin','error'].includes(r.event) && intervals.has(r.turn))
      intervals.get(r.turn)[1]=t;
  }
  let voice=0;
  for (const [start,end] of intervals.values()) voice+=Math.max(0,Math.min(60,(end-start)/1000));
  return {voice,seconds:Math.max(seconds,voice), commands:rows.filter(r=>r.event==='transcript' && r.text).length,
    taps:rows.filter(r=>r.event==='tap').length};
}
if (typeof module !== 'undefined') module.exports = {summarize};
else {
  const $ = id=>document.getElementById(id);
  const today = new Date();
  $('day').value = new Date(today - today.getTimezoneOffset()*60000).toISOString().slice(0,10);
  let timeout, request;
  function clearReport() {
    request?.abort();
    clearTimeout(timeout);
    $('password').value='';
    $('lock').hidden=$('report').hidden=true;
    for (const id of ['timeline','totals','status']) $(id).replaceChildren();
  }
  $('lock').onclick=clearReport;
  window.addEventListener('pagehide',clearReport);
  $('day').onchange=clearReport;
  function add(parent,tag,content='') {
    const el=document.createElement(tag);
    el.textContent=content;
    parent.append(el);
    return el;
  }
  function render(rows) {
    const {voice,seconds,commands,taps}=summarize(rows);
    const duration=Math.floor(seconds/60)+'m '+Math.floor(seconds%60)+'s';
    for (const [name,value] of [['Estimated active time',duration],['Voice time',Math.round(voice)+'s'],['Voice commands',commands],['Taps',taps]]) {
      const box=add($('totals'),'div');
      add(box,'small',name);
      add(box,'strong',value);
    }
    const groups=new Map();
    for (const r of rows) {
      if (!groups.has(r.session)) groups.set(r.session,[]);
      groups.get(r.session).push(r);
    }
    for (const group of [...groups.values()].reverse()) {
      const panel=add($('timeline'),'details');
      const first=group[0];
      const label=group.find(r=>['transcript','text'].includes(r.event) && r.text)?.text || group.find(r=>r.control)?.control || first.event;
      add(panel,'summary',first.ts.slice(11,19)+'  ·  '+label.slice(0,68)+'  ·  '+group.length+' events');
      panel.ontoggle=()=>{
        if (!panel.open || panel.children.length>1) return;
        for (const r of group) {
          const el=add(panel,'article');
          add(el,'time',r.ts.slice(11,19));
          add(el,'b',r.event.replaceAll('_',' '));
          const {ts,session,event,turn,...data}=r;
          const info=add(el,'span',Object.entries(data).map(([k,v])=>k==='text'?v:k+' '+v).join(' · '));
          if (turn) add(info,'small','  #'+turn.slice(0,5));
        }
      };
    }
    $('report').hidden=$('lock').hidden=false;
    timeout=setTimeout(clearReport,300000);
  }
  document.querySelector('form').onsubmit=async e=>{
    e.preventDefault();
    const body=JSON.stringify({day:$('day').value,password:$('password').value});
    clearReport();
    request=new AbortController();
    $('status').textContent='Reading the Pi…';
    try {
      const res=await fetch('/api/family/activity',{method:'POST',headers:{'Content-Type':'application/json'},body,signal:request.signal});
      if (!res.ok) throw Error(res.status===403?'Check the Pi password.':'Check the Pi connection and local SSH settings.');
      const {rows}=await res.json();
      $('status').textContent=rows.length?'Locks after five minutes.':'No activity recorded for this day.';
      if (rows.length) render(rows);
    } catch(err) { if (err.name!=='AbortError') $('status').textContent=err.message; }
  };
}
