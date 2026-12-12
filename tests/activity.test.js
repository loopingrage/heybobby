const {test} = require('node:test');
const assert = require('node:assert/strict');
const {summarize} = require('../public/activity');

test('an idle card and background events add no time',()=>{
  const row=(event,ms)=>({event,ts:new Date(ms).toISOString(),text:'example'});
  const report=summarize([row('wake',0),row('transcript',6000),row('state',10000),
    row('card',30000),row('tap',3600000)]);
  assert.deepEqual(report,{voice:0,commands:1,taps:1,seconds:16});
});

test('voice time stops after playback and excludes unanswered windows',()=>{
  const rows=['wake','transcript','reply','speech','follow_up','end'].map((event,i)=>({
    ts:new Date(i*3000).toISOString(),event,text:'ok',turn:i<4?'a':'b'
  }));
  assert.equal(summarize(rows).voice,9);
});
