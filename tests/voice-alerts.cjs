// node tests/voice-alerts.cjs (Node 18+). No Android runtime, file writes or network.
// Runs the application's complete inline script. DOM, time, storage and native sound are simulated.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const test = require('node:test');
const html = fs.readFileSync('app/src/main/assets/index.html', 'utf8');
const script = new vm.Script(html.split('<script>')[1].split('</script>')[0], {filename: 'index.html'});
const initial = new Date(2026, 11, 13, 8).getTime();
const minute = 60000;
const jasmine = 'jasmine_brew_done', black = 'blacktea_brew_done', generic = 'generic_brew_done';
const prepare = 'pearl_prepare', discard = 'pearl_discard', expiry = 'generic_expiry_alert';

function page(data = {}, now = initial) {
  const dom = {}, handlers = {}, trace = [];
  for (const [,id] of html.split('<script>')[0].matchAll(/\bid="([^"]+)"/g)) {
    dom[id] = {className:'', style:{}, setAttribute(){}, innerHTML:''};
  }
  const sound = {alarm:false, token:'', clips:[], events:[], get ringing(){return this.alarm && !this.token;}};
  const app = vm.createContext({
    Date: class extends Date {
      constructor(...args){super(...(args.length ? args : [now]));}
      static now(){return now;}
    },
    document: {getElementById:id=>dom[id] || null, addEventListener(type,fn){
      (handlers[type] || (handlers[type]=[])).push(fn);
    }},
    localStorage: {getItem:k=>data[k] ?? null, setItem:(k,v)=>data[k]=String(v)},
    setInterval(){}, clearInterval(){}, setTimeout(){}, clearTimeout(){},
    AndroidBridge: {
      brewTrace:msg=>trace.push(msg),
      playAlarm(){sound.alarm = true; sound.events.push('alarm');},
      stopAlarm(){sound.alarm = false; sound.events.push('stop');},
      setVoice(token, key, deadline, alarmNeeded){
        if (!alarmNeeded) sound.alarm = false;
        sound.token = token;
        if (token) {
          sound.events.push(key);
          sound.clips.push({token,key,deadline});
        }
      }
    }
  });
  app.window = app;
  script.runInContext(app);
  return {
    app, sound, data, handlers, trace,
    keys:()=>sound.clips.map(c=>c.key),
    jump(ms){now+=ms; app.nativeTick();},
    reload:()=>page({...data},now),
    finish(ok=true,token=sound.token){assert.ok(token); app.onVoiceFinished(token,ok);},
    brew(name='茉莉',duration=1,life=0){
      app.startBrew(name,duration,life);
      return app.brewItems.find(t=>t.id===Math.max(...app.brewItems.map(x=>x.id)));
    },
    pearl(minutes=16,name='珍珠'){
      app.addExpiryByDuration(name,minutes,'solid');
      return app.expiryItems[app.expiryItems.length-1];
    }
  };
}

test('01 exact jasmine aliases',()=>{
  const p=page();
  for(const name of ['茉莉',' 茉莉茶 ','茉莉花茶','茉莉茶汤']) assert.equal(p.app.brewVoiceKey(name),jasmine);
  p.brew(); p.jump(minute);
  assert.deepEqual(p.keys(),[jasmine]);
});
test('02 exact black tea aliases',()=>{
  const p=page();
  assert.equal(p.app.brewVoiceKey('红茶茶汤'),black);
  p.brew('红茶'); p.jump(minute);
  assert.deepEqual(p.keys(),[black]);
});
test('03 custom tea and near matches use generic',()=>{
  const p=page();
  for(const name of ['茉莉奶茶','红茶拿铁','大红茶','乌龙','constructor']) assert.equal(p.app.brewVoiceKey(name),generic);
  p.brew('乌龙'); p.jump(minute);
  assert.deepEqual(p.keys(),[generic]);
});
test('04 dedicated clip fails, try generic once',()=>{
  const p=page();
  p.brew(); p.jump(minute); p.finish(false); p.finish();
  assert.deepEqual(p.keys(),[jasmine,generic]);
  assert.ok(p.sound.ringing);
});
test('05 raw expiry minus 15, not orange warning',()=>{
  const p=page();
  const t=p.pearl(240);
  p.jump(215*minute);
  assert.ok(t.preWarnPopped);
  p.jump(10*minute-1000);
  assert.deepEqual(p.keys(),[]);
  p.jump(1000);
  assert.deepEqual(p.keys(),[prepare]);
  assert.equal(p.sound.clips[0].deadline,t.expireAt-14*minute);
});
test('06 later valid batch, independent of array order or numeric ID',()=>{
  const p=page();
  const t=p.pearl(); p.jump(1000);
  const later=p.pearl(240);
  later.id=t.id-10;
  p.app.expiryItems.reverse();
  p.jump(minute-1000);
  assert.deepEqual(p.keys(),[discard]);
});
test('07 no successor when earlier, tied, removed, completed, wrong material or unknown creation',()=>{
  const p=page();
  p.pearl(240); p.jump(1000); p.pearl(); p.pearl(240); p.jump(1000);
  p.pearl(240,'黑珍珠');
  delete p.pearl(240).createdAt;
  p.app.removeExpiryById(p.pearl(240).id,'',false);
  p.app.completeAlarmTask('expiry',p.pearl(240).id);
  p.jump(minute-1000);
  assert.deepEqual(p.keys(),[prepare]);
});
test('08 repeated ticks, completion and undo cannot repeat voice',()=>{
  const p=page();
  const t=p.brew(); p.jump(minute);
  p.app.tick(true); p.app.onPanelShown(); p.jump(1000); p.finish();
  p.app.completeAlarmTask('brew',t.id); p.app.undoDeleteExpiry();
  p.jump(1000); assert.deepEqual(p.keys(),[jasmine]); assert.ok(p.sound.ringing);
});
test('09 reload after dispatch resumes alarm without duplicate speech',()=>{
  for(const kind of ['brew','pearl']){
    const p=page(); p[kind](); p.jump(minute);
    assert.equal(p.keys().length,1);
    const q=p.reload(); q.jump(1000);
    assert.deepEqual(q.keys(),[]); assert.ok(q.sound.ringing);
  }
});
test('10 simultaneous voices, brew priority then expiry, sequential handoff',()=>{
  const p=page(); p.pearl(); p.brew(); p.brew('红茶'); p.jump(minute);
  assert.deepEqual(p.keys(),[jasmine]); assert.equal(p.sound.ringing,false);
  const token=p.sound.token;
  p.finish(); p.finish(true,token);
  assert.deepEqual(p.keys(),[jasmine,black]);
  p.finish(); assert.deepEqual(p.keys(),[jasmine,black,prepare]);
  p.finish(); assert.ok(p.sound.ringing);
});
test('11 finish resumes only an unconfirmed alarm, late callback ignored',()=>{
  const p=page(); const t=p.brew(); p.jump(minute);
  assert.deepEqual(p.sound.events,[jasmine,'alarm']);
  const token=p.sound.token;
  p.app.completeAlarmTask('brew',t.id); p.finish(true,token);
  assert.equal(p.sound.token,''); assert.equal(p.sound.ringing,false);
  const q=page(); q.brew(); q.jump(minute); q.finish();
  assert.ok(q.sound.ringing);
});
test('12 deleting queued sources removes their clips',()=>{
  const p=page(); const e=p.pearl(); p.brew(); const b=p.brew('红茶');
  p.jump(minute); p.app.removeBrew(b.id); p.app.removeExpiryById(e.id,'',false); p.finish();
  assert.deepEqual(p.keys(),[jasmine]); assert.ok(p.sound.ringing);
});
test('13 missing dedicated and generic, other tasks and ring survive',()=>{
  const p=page(); p.brew('红茶'); p.pearl(); p.jump(minute);
  p.finish(false); p.finish(false); p.finish(false);
  assert.deepEqual(p.keys(),[black,generic,prepare]);
  assert.ok(p.sound.ringing);
});
test('14 DEV-001 cancel pair, undo, complete and keep paired expiry',()=>{
  const p=page(); const a=p.brew('茉莉',1,240); const b=p.brew('茉莉',2,240);
  p.app.removeBrew(a.id); assert.equal(p.app.expiryItems.length,1);
  assert.equal(p.app.expiryItems[0].sourceBrewId,b.id);
  p.app.undoDeleteExpiry(); p.jump(minute); p.app.completeAlarmTask('brew',a.id);
  assert.equal(p.app.expiryItems.length,2); assert.equal(p.sound.ringing,false);
  assert.deepEqual(p.keys(),[jasmine]);
});
test('15 stale or deleted pearl after restart never announces 15',()=>{
  for(const ms of [2*minute,16*minute,24*minute]){
    const p=page(); p.pearl();
    const q=page({...p.data},initial+ms);
    assert.deepEqual(q.keys(),[]);
  }
  const p=page(); p.app.removeExpiryById(p.pearl().id,'',false);
  assert.deepEqual(page({...p.data},initial+minute).keys(),[]);
});
test('16 queued pearls lose eligibility when 15 minute window expires',()=>{
  const p=page(); p.brew(); const t=p.pearl(); p.jump(minute); p.jump(minute);
  assert.equal(t.voiceCue,null);
  assert.deepEqual(p.keys(),[jasmine]); assert.ok(p.sound.ringing);
  assert.deepEqual(page({...p.data},initial+minute).keys(),[]);
});
test('17 final warning suppresses speech and keeps alarm',()=>{
  const p=page(); const t=p.pearl(6,'木薯'); p.brew(); p.jump(minute);
  assert.deepEqual(p.keys(),[]); assert.ok(p.sound.ringing);
  p.app.confirmUltimatumScrap(t.id); assert.deepEqual(p.keys(),[jasmine]);
});
test('18 closing mode stops speech, queued and late callbacks cannot ring',()=>{
  const p=page(); p.brew(); p.brew('红茶'); p.app.closeConfig={enabled:true,time:'18:00'};
  p.jump(minute); const token=p.sound.token;
  p.jump(599*minute); p.finish(true,token);
  assert.equal(p.sound.token,''); assert.equal(p.sound.ringing,false);
  assert.deepEqual(p.keys(),[jasmine]);
});
test('19 valid queued event survives reload, claimed one does not',()=>{
  const p=page(); p.pearl(); p.brew(); p.jump(minute);
  const q=p.reload(); assert.deepEqual(q.keys(),[prepare]);
  assert.deepEqual(q.reload().keys(),[]);
});
test('20 JS callback timeout releases suppression',()=>{
  const p=page(); p.brew(); p.jump(minute); p.jump(15000);
  assert.equal(p.sound.token,''); assert.ok(p.sound.ringing);
});
test('21 no new alarm for exact 15 minute voice-only task, shorter tasks skip',()=>{
  const p=page(); p.pearl(15); p.finish(); assert.equal(p.sound.ringing,false);
  p.pearl(14); assert.deepEqual(p.keys(),[prepare]);
});
test('22 write or bridge failure does not suppress normal alarm',()=>{
  for(const failure of ['storage','bridge']){
    const p=page(); p.brew();
    const fail=()=>{throw Error(failure);};
    if(failure==='storage') p.app.localStorage.setItem=fail;
    else p.app.AndroidBridge.setVoice=fail;
    p.jump(minute); assert.ok(p.sound.ringing);
  }
});
test('23 voice preempts a ringing task; confirm both during playback',()=>{
  const p=page(); p.pearl(16,'木薯'); p.brew('红茶',2); p.jump(minute);
  assert.deepEqual(p.keys(),[expiry]); p.finish();
  assert.ok(p.sound.ringing); p.jump(minute);
  assert.deepEqual(p.keys(),[expiry,black]); assert.equal(p.sound.ringing,false);
  const token=p.sound.token; p.app.completeAllAlarmTasks(); p.finish(true,token);
  assert.equal(p.sound.token,''); assert.equal(p.sound.ringing,false);
});
test('24 imminent expiry interrupts voice, stale callback cannot resume it',()=>{
  const p=page(); p.pearl(6.05,'木薯'); p.brew(); p.jump(minute);
  const token=p.sound.token; p.jump(3000); p.finish(false,token);
  assert.deepEqual(p.keys(),[jasmine]); assert.ok(p.sound.ringing);
});
test('25 complete active brew while other voice is queued',()=>{
  const p=page(); const t=p.brew(); p.brew('红茶'); p.jump(minute);
  const token=p.sound.token; p.app.completeAlarmTask('brew',t.id);
  p.finish(false,token); assert.deepEqual(p.keys(),[jasmine,black]);
  assert.equal(p.sound.ringing,false); p.finish(); assert.ok(p.sound.ringing);
});
test('26 pre-upgrade already alerted tasks only resume their ring',()=>{
  const p=page(); p.pearl(); p.brew(); p.jump(minute);
  for(const key of [p.app.EXP_KEY,p.app.BREW_KEY]){
    const tasks=JSON.parse(p.data[key]); delete tasks[0].voiceCue;
    p.data[key]=JSON.stringify(tasks);
  }
  const q=p.reload(); assert.deepEqual(q.keys(),[]); assert.ok(q.sound.ringing);
});

// DEV-002-B: exercise the real custom forms, presets and shared task queue.
function customTea(p,name) {
  const a=p.app;
  a.openBrewModal();
  a.document.getElementById('brewName').value=name;
  a.document.getElementById('brewMins').value='1';
  a.document.getElementById('brewExpHours').value='1';
  a.confirmCustomBrew();
  return a.brewItems[0];
}
function manual(p,name,minutes=16) {
  const a=p.app;
  a.openExpiryModal();
  a.selectExpModalMode('duration');
  a.document.getElementById('expName').value=name;
  a.document.getElementById('expHours').value='0';
  a.document.getElementById('expMins').value=String(minutes);
  a.confirmCustomExpiry();
  return a.expiryItems[a.expiryItems.length-1];
}
test('B01 custom tea uses generic, no substring match',()=>{
  const p=page(); customTea(p,'茉莉红茶拼配'); p.jump(minute);
  assert.deepEqual(p.keys(),[generic]);
});
test('B02 jasmine uses dedicated audio via custom form',()=>{
  const p=page(); customTea(p,'茉莉'); p.jump(minute);
  assert.deepEqual(p.keys(),[jasmine]);
});
test('B03 black tea uses dedicated audio first and falls back once',()=>{
  const p=page(); customTea(p,'红茶'); p.jump(minute);
  assert.deepEqual(p.keys(),[black]); p.finish(false); p.finish();
  assert.deepEqual(p.keys(),[black,generic]); assert.ok(p.sound.ringing);
});
test('B04 manual pearl uses dedicated rule regardless of category',()=>{
  for(const next of [false,true]){
    const p=page(); manual(p,'珍珠'); p.jump(1000);
    if(next) p.app.addExpiryByDuration('珍珠',240,'tea');
    p.jump(minute-1000); assert.deepEqual(p.keys(),[next ? discard : prepare]);
  }
});
test('B05 manual clock and duration use generic at raw expiry minus 15',()=>{
  for(const clock of [true,false]){
    const p=page(),a=p.app;
    if(clock){
      a.openExpiryModal(); a.document.getElementById('expName').value='自制糖浆';
      a.pickExpHour(8); a.pickExpMin(30); a.confirmCustomExpiry();
    } else manual(p,'黑珍珠',30);
    p.jump(5*minute); assert.ok(a.expiryItems[0].preWarnPopped); assert.deepEqual(p.keys(),[]);
    p.jump(10*minute); assert.deepEqual(p.keys(),[expiry]);
    assert.equal(p.sound.clips[0].deadline,initial+16*minute);
  }
});
test('B06 quick preset besides pearl uses generic',()=>{
  const p=page(); p.app.clickExpPreset(1);
  const t=p.app.expiryItems[0]; assert.equal(t.name,'木薯');
  p.jump(t.expireAt-initial-15*minute); assert.deepEqual(p.keys(),[expiry]);
});
test('B07 synced tea expiry remains after brew confirmation',()=>{
  const p=page(); const b=customTea(p,'红茶'); p.jump(minute); p.finish();
  p.app.completeAlarmTask('brew',b.id);
  assert.equal(p.app.expiryItems[0].sourceBrewId,b.id);
  p.jump(44*minute); assert.deepEqual(p.keys(),[black,expiry]);
});
test('B08 mixed simultaneous alerts share one channel with brew first',()=>{
  const p=page(); manual(p,'奶冻'); manual(p,'珍珠'); manual(p,'芋圆'); p.brew();
  p.jump(minute);
  const order=[jasmine,expiry,prepare,expiry];
  for(let i=0;i<order.length;i++){
    assert.deepEqual(p.keys(),order.slice(0,i+1)); assert.equal(p.sound.ringing,false); p.finish();
  }
  assert.ok(p.sound.ringing);
});
test('B09 identical names and clips, each batch plays only once',()=>{
  const p=page(); const a=manual(p,'奶冻'),b=manual(p,'奶冻'); p.jump(minute);
  p.app.tick(true); p.finish(); p.app.tick(true); p.finish(); p.jump(1000);
  assert.deepEqual(p.keys(),[expiry,expiry]);
  assert.deepEqual(p.sound.clips.map(c=>c.token),[a,b].map(t=>'expiry:'+t.id+':'+expiry));
});
test('B10 orange successor still counts',()=>{
  const p=page(); manual(p,'珍珠'); p.jump(1000); const next=manual(p,'珍珠',20);
  p.jump(minute-1000); assert.equal(p.app.getExpiryBucket(next,initial+minute),'prewarn');
  assert.deepEqual(p.keys(),[discard]);
});
test('B11 short and missed windows skip speech, ordinary alerts remain',()=>{
  const p=page(); manual(p,'糖浆',14); p.jump(9*minute);
  assert.deepEqual(p.keys(),[]); assert.ok(p.sound.ringing); assert.ok(p.app.isUltimatumLocked);
  const q=page(); manual(q,'糖浆'); q.jump(2*minute);
  assert.deepEqual(q.keys(),[]); assert.ok(q.sound.ringing);
  assert.deepEqual(q.reload().keys(),[]);
  const r=page(); manual(r,'糖浆',15); assert.deepEqual(r.keys(),[expiry]);
});
test('B12 missing generic tea or expiry audio still rings',()=>{
  for(const kind of [generic,expiry]){
    const p=page(); if(kind===generic) customTea(p,'乌龙'); else manual(p,'糖浆');
    p.jump(minute); p.finish(false); assert.deepEqual(p.keys(),[kind]); assert.ok(p.sound.ringing);
  }
});
test('B13 cancel and undo DEV-001 linked pair restores expiry alert',()=>{
  const p=page(); const b=customTea(p,'乌龙'); p.app.removeBrew(b.id);
  assert.equal(p.app.expiryItems.length,0); assert.equal(p.app.brewItems.length,0);
  p.app.undoDeleteExpiry(); assert.equal(p.app.expiryItems[0].sourceBrewId,b.id);
  p.jump(minute); p.app.completeAlarmTask('brew',b.id);
  p.jump(44*minute); assert.deepEqual(p.keys(),[generic,expiry]);
});
test('B14 reload keeps pending generic expiry, never repeats a claimed one',()=>{
  const p=page(); manual(p,'奶冻'); manual(p,'芋圆'); p.jump(minute);
  const q=p.reload(); assert.deepEqual(q.keys(),[expiry]);
  assert.notEqual(q.sound.token,p.sound.token); q.finish();
  const r=q.reload(); assert.deepEqual(r.keys(),[]); assert.ok(r.sound.ringing);
});
test('B15 successor with processing alarm remains valid until actual expiry',()=>{
  const p=page(); manual(p,'珍珠',18); p.jump(minute); const next=manual(p,'珍珠',16);
  p.jump(minute); assert.ok(next.actionAlerted); p.finish(); p.jump(minute);
  assert.deepEqual(p.keys(),[prepare,discard]);
  assert.equal(p.app.hasNextPearl(p.app.expiryItems[0],next.expireAt),false);
});
test('B16 deleted, completed or stale generic expiry is removed from queue',()=>{
  for(const op of ['delete','complete','late']){
    const p=page(); const t=manual(p,'糖浆'); p.brew(); p.jump(minute);
    if(op==='delete') p.app.removeExpiryById(t.id,'',false);
    else if(op==='complete') p.app.completeAlarmTask('expiry',t.id);
    else p.jump(minute);
    if(p.sound.token) p.finish();
    assert.deepEqual(p.keys(),[jasmine]); assert.deepEqual(p.reload().keys(),[]);
  }
});

// Static checks, not execution of the Java service.
const java = fs.readFileSync('app/src/main/java/com/expiry/app/FloatingService.java','utf8');
test('static: voice asset whitelist and packaged audio',()=>{
  for(const key of [jasmine,black,prepare,discard,generic,expiry]){
    assert.ok(java.includes('case "' + key + '":'));
    const path='app/src/main/assets/audio/'+key+'.mp3';
    assert.ok(fs.statSync(path).size>0);
  }
  assert.match(fs.readFileSync('app/build.gradle','utf8'),/noCompress\s+'mp3'/);
});
test('static: Java bridge, watchdog suppression and cleanup',()=>{
  assert.match(java,/@JavascriptInterface\s+public void setVoice\(/);
  assert.match(java,/window\.onVoiceFinished/);
  assert.match(java,/void alarmWatchdog\(\)\s*\{\s*if \(!alarmActive \|\| !voiceToken\.isEmpty\(\)\) return;/);
  assert.match(java,/if \(!alreadyRinging && voiceToken\.isEmpty\(\)\)/);
  assert.match(java,/if \(alarmActive && voiceToken\.isEmpty\(\)\) startPlayer/);
  assert.match(java,/stopAlertAnimation\(\);\s*clearVoice\(\);\s*stopAlarmInternal\(\);/);
});

// BUG-001: dispatch the actual registered ES5 handlers with a simulated hit test.
function gesturePage(data) {
  const p = page(data);
  const a = p.app;
  const row = a.document.getElementById('brewBtnRow');
  const buttons = Array.from(row.innerHTML.matchAll(/<button[^>]*data-brew="(\d+)"[^>]*>/g), match => {
    assert.doesNotMatch(match[0], /onclick/i);
    return {parentNode:row, getAttribute:name=>name==='data-brew' ? match[1] : null};
  });
  assert.equal(buttons.length,2);
  a.switchTab('brew');
  let hit = buttons[0], epoch = 1;
  a.document.elementFromPoint=()=>hit;
  a.AndroidBridge.brewPanelEpoch=()=>epoch;
  const point = (id=1,x=12)=>({identifier:id,clientX:x,clientY:20});
  function send(type,target,props={}) {
    for(const handler of p.handlers[type]||[]) {
      handler({target,cancelable:true,preventDefault(){},...props});
    }
  }
  function down(i=0){
    hit=buttons[i];
    send('touchstart',{parentNode:hit},{touches:[point()]});
  }
  function up(id=1){
    send('touchend',buttons[0],{touches:[],changedTouches:[point(id)]});
  }
  function tap(i=0){
    down(i); up(); send('click',buttons[i]);
  }
  function counts(b,e){
    assert.equal(a.brewItems.length,b);
    assert.equal(a.expiryItems.length,e);
  }
  return {...p,buttons,point,send,down,up,tap,counts,hit:x=>{hit=x;},epoch:x=>{epoch=x;}};
}

for (const [index,seconds,key] of [[0,480,jasmine],[1,720,black]]) {
  test('BUG-001 no extra batch through '+seconds+'s, popup, voice and undo',()=>{
    const p=gesturePage(), a=p.app;
    p.tap(index); p.counts(1,1);
    const b=a.brewItems[0], e=a.expiryItems[0];
    assert.equal(b.endAt,initial+seconds*1000);
    assert.equal(e.sourceBrewId,b.id);
    a.switchTab('expiry'); a.onPanelHidden();
    let opens=0;
    a.AndroidBridge.openPanel=()=>{opens++;};
    for(let s=1;s<=seconds;s++){
      p.jump(1000); a.tick(false); a.render();
      p.counts(1,1); assert.equal(a.brewItems[0],b); assert.equal(a.expiryItems[0],e);
      assert.equal(b.endAt,initial+seconds*1000);
    }
    assert.equal(opens,1); assert.equal(a.currentTab,'brew'); a.onPanelShown();
    assert.deepEqual(p.keys(),[key]); p.finish();
    p.counts(1,1); a.openAlarmDoneModal(); a.completeAllAlarmTasks(); p.counts(0,1);
    a.undoDeleteExpiry(); p.counts(1,1); assert.equal(a.brewItems[0],b);
    assert.equal(p.trace.filter(t=>t.startsWith('create ')).length,1);
    assert.ok(p.trace.includes('auto-open')); assert.ok(p.trace.includes('tab auto expiry>brew'));
    assert.ok(p.trace.includes('link id='+b.id+' expiry='+e.id));
    const restored=p.reload();
    assert.ok(restored.trace.includes('restore id='+b.id+' end='+b.endAt));
    assert.ok(restored.trace.includes('restore-link id='+b.id+' expiry='+e.id));
    assert.deepEqual(restored.keys(),[]);
  });
}
test('BUG-001 bare synthetic click, duplicate release and repeated immediate taps',()=>{
  const p=gesturePage();
  p.send('click',p.buttons[0]); p.up(); p.counts(0,0);
  p.tap(); p.up(); p.send('click',p.buttons[0]); p.counts(1,1);
  p.tap(); p.tap(); p.counts(3,3);
  assert.equal(new Set(p.app.brewItems.map(t=>t.id)).size,3);
  const b=p.app.brewItems[1];
  p.app.removeBrew(b.id); p.counts(2,2);
  p.app.undoDeleteExpiry(); p.counts(3,3);
  assert.ok(p.app.expiryItems.some(t=>t.sourceBrewId===b.id));
});
test('BUG-001 automatic switch while touching expiry footer never starts tea',()=>{
  const p=gesturePage(),a=p.app; p.tap(1); a.switchTab('expiry');
  p.send('touchstart',a.document.getElementById('footerExpiry'),{touches:[p.point()]});
  p.jump(720000); a.onPanelShown(); p.up(); p.send('click',p.buttons[0]);
  p.finish(false); p.finish(false); p.counts(1,1);
  assert.ok(p.sound.ringing); p.tap(0); p.counts(2,2);
});
for(const [reason,interrupt] of Object.entries({
  tab:p=>{p.app.applyTabUi('expiry'); p.app.applyTabUi('brew');},
  panel:p=>{p.app.onPanelHidden(); p.app.onPanelShown();},
  native:p=>p.epoch(2),
  redraw:p=>p.app.renderQuickButtons(),
  cards:p=>{p.app.lastContentSig='';p.app.render();},
  popup:p=>{p.app.openBrewModal();p.app.closeModals();},
  cancel:p=>p.send('touchcancel',p.buttons[0]),
  scroll:p=>p.send('scroll',p.app.document.getElementById('footerBrew')),
  slide:p=>p.send('touchmove',p.buttons[0],{touches:[p.point(1,100)]}),
  multi:p=>p.send('touchstart',p.buttons[0],{touches:[p.point(),p.point(2)]}),
  retarget:p=>p.hit(p.buttons[1]),
  covered:p=>p.hit(null),
  finger:p=>p.up(2)
})){
  test('BUG-001 rejects stale gesture after '+reason+' then accepts next tap',()=>{
    const p=gesturePage(); p.down(); interrupt(p); p.up(); p.send('click',p.buttons[0]);
    p.counts(0,0); p.tap(); p.counts(1,1);
  });
}
test('BUG-001 true card replacement invalidates press, regular ticks retain it',()=>{
  const p=gesturePage(); p.tap(); p.down(); p.jump(1000); p.up(); p.counts(2,2);
  p.app.autoPopupEnabled=false;
  p.down(); p.jump(479000); p.up(); p.counts(2,2);
  p.jump(15000); p.counts(2,2);
});
test('BUG-001 keyboard activation consumes one key pair',()=>{
  const p=gesturePage();
  for(const type of ['keydown','keydown','keyup','click','keyup']) p.send(type,p.buttons[1],{keyCode:13});
  p.counts(1,1); assert.equal(p.app.brewItems[0].totalMs,720000);
});
test('BUG-001 custom source distinguishable, trace failure cannot block creation',()=>{
  const p=gesturePage(); const b=customTea(p,'private-name');
  assert.ok(p.trace.some(t=>t.startsWith('create custom id='+b.id+' ')));
  assert.ok(!p.trace.join(' ').includes('private-name'));
  p.app.AndroidBridge.brewTrace=()=>{throw Error('unavailable');};
  p.tap(); p.counts(2,2);
});
test('BUG-001 static: native dispatch, voice events, bounded storage and clock diagnostics',()=>{
  assert.match(java,/return super\.dispatchTouchEvent\(event\)/);
  assert.match(java,/getSharedPreferences\("brew_trace", MODE_PRIVATE\)/);
  assert.match(java,/seq % 128/);
  assert.match(java,/else if \(brewPanelEpoch < 0\) brewPanelEpoch = \+\+panelSequence/);
  assert.match(java,/System\.currentTimeMillis\(\) - SystemClock\.elapsedRealtime\(\)/);
  for(const event of ['clock-jump','voice-start','voice-end']) assert.ok(java.includes(event));
});

// v1.4.0 — reuse the real inline script with the same fake clock and bridge.
const dayMs=1440*minute, dueClip='short_expiry_today', lateClip='short_expiry_overdue';
function shift(h=8,m=0,time='18:30'){
  const p=page({},new Date(2026,11,13,h,m).getTime());
  p.app.closeConfig={enabled:!!time,time:time||'20:00'};
  p.app.saveAll();
  return p;
}
function addShort(a,expiryDate='2026-12-13',name='粉',openedDate='2026-12-10'){
  a.shortSaveForm({openedDate,expiryDate,name});
  return a.shortData.items.at(-1);
}
function digits(a,s){ for(const n of s)a.shortKey(n); }
function processOne(a,id,type='scrap',code='1213'){
  a.verifyShort(id,type);digits(a,code);a.confirmShort();
}

test('A old ring inherited, independent volume persistence and resets',()=>{
  const p=page({store_timer_alarm_vol_v1:'80'}),a=p.app;
  assert.deepEqual([a.alarmVolume,a.voiceVolume],[80,100]);
  const calls=[];
  a.AndroidBridge.setVoiceVolume=v=>calls.push(['v',v]);
  a.AndroidBridge.setAlarmVolume=v=>calls.push(['r',v]);
  a.onVoiceVolChange(50);a.resetAlarmVol();
  assert.deepEqual(calls,[['v',50],['r',100]]);
  const b=p.reload().app;
  assert.deepEqual([b.alarmVolume,b.voiceVolume],[100,50]);
  b.onAlarmVolChange(80);b.resetVoiceVol();
  assert.deepEqual([b.alarmVolume,b.voiceVolume],[80,100]);
});
test('A native static: volume guard uses active channel, watchdog on handoff and failure',()=>{
  assert.match(java,/!voiceToken.isEmpty\(\) \|\| previewVoice\) \? voiceVolumePercent : alarmVolumePercent/);
  assert.match(java,/if \(previewing \|\| alarmActive \|\| !voiceToken.isEmpty\(\)\) \{\s*target = calcAlarmTargetVolume/);
  assert.match(java,/if \(mediaPlayer == null\) \{\s*raiseVolumeForAlarm\(\);\s*if \(!startPlayer/);
  assert.match(java,/if \(wasBusy && alarmActive\) alarmWatchdog/);
  assert.match(java,/if \(savedVolume < 0\) \{\s*savedVolume = audioManager/);
});
test('A native static: preview timeout, completion, error, release and real alert priority',()=>{
  assert.match(java,/previewInternal\(String key, boolean voice\) \{\s*if \(!initialized \|\| alarmActive \|\| !voiceToken.isEmpty\(\)\) return;/);
  assert.match(java,/endPreview\(\) \{\s*if \(!previewing\) return;\s*cancelPreview\(\);\s*restoreVolume/);
  assert.equal(java.match(/if \(player == mediaPlayer\) endPreview/g).length,2);
  assert.match(java,/postDelayed\(previewTimeout/);
  assert.match(java,/cancelPreview\(\);\s*boolean alreadyRinging/);
  for(const clip of [dueClip,lateClip]){
    assert.ok(java.includes('case "'+clip+'":'));
    assert.ok(fs.statSync('app/src/main/assets/audio/'+clip+'.mp3').size>1000);
  }
});
test('B strict dates, leap years, month clamp and invalid forms',()=>{
  const a=page().app;
  assert.equal(a.dayNo('2028-03-01')-a.dayNo('2028-02-28'),2);
  assert.equal(a.dayNo('2027-01-01')-a.dayNo('2026-12-31'),1);
  for(const d of ['2026-02-29','2026-04-31','2026-13-01','',null])addShort(a,d);
  addShort(a,'2026-12-09'); addShort(a,'2026-12-15','   ');addShort(a,'2026-12-21','粉','2026-12-14');
  assert.equal(a.shortData.items.length,0);
  a.shortPick={parts:[2028,1,31]};
  a.changeShortDate(1,2);assert.equal(a.shortPick.parts[2],29);
  a.changeShortDate(0,2027);assert.equal(a.shortPick.parts[2],28);
});
test('B batches, escaped names, order, late badge, reload and isolated corruption',()=>{
  const p=page(),a=p.app;
  for(const d of [16,14,13,12,13])addShort(a,'2026-12-'+d,'<a>');
  assert.equal(new Set(a.shortData.items.map(x=>x.id)).size,5);
  assert.deepEqual(Array.from(a.shortSummary().rows,x=>+x.expiryDate.slice(-2)),[12,13,13,14,16]);
  assert.equal(a.el('badgeShort').innerHTML,'3');assert.ok(a.shortRows().includes('&lt;a&gt;'));
  a.shortData.items.push(null);a.saveShort(a.shortData);
  const b=p.reload().app;assert.equal(b.shortData.items.length,5);assert.equal(b.shortData.damaged.length,1);
});
test('B transition by local date, no list replacement or writes on stable ticks',()=>{
  const p=page(),a=p.app;addShort(a,'2026-12-15');a.switchTab('short');
  const view=a.shortSummary();let count=0;
  const save=a.localStorage.setItem;a.localStorage.setItem=(k,v)=>{if(k===a.SHORT_KEY) count++;save(k,v)};
  p.jump(minute);assert.equal(a.shortSummary(),view);assert.equal(count,0);
  p.jump(dayMs);assert.equal(a.shortSummary().tomorrow,1);
  p.jump(dayMs);assert.equal(a.shortSummary().due,1);
  p.jump(dayMs);assert.equal(a.shortSummary().late,1);assert.deepEqual(p.keys(),[lateClip]);
});
test('B failed insert and failed history transaction preserve original list',()=>{
  const a=page().app,r=addShort(a);
  a.localStorage.setItem=()=>{throw Error('quota')};addShort(a);
  processOne(a,r.id);assert.equal(a.shortData.items.length,1);assert.equal(a.shortData.history.length,0);
  assert.match(a.el('toastBar').innerHTML,/失败/);
});
test('C incomplete, wrong, clear, backspace, cancel, confirmation and duplicate',()=>{
  const a=page().app,r=addShort(a);a.verifyShort(r.id,'used');digits(a,'121');a.confirmShort();
  digits(a,'4');a.confirmShort();assert.equal(a.shortData.items.length,1);
  a.shortKey('退格');digits(a,'3');assert.equal(a.shortData.history.length,0);
  a.finishShort();a.verifyShort(r.id,'used');assert.equal(a.shortCheck.code,'');
  digits(a,'1213');a.confirmShort();a.confirmShort();
  assert.equal(a.shortData.history.length,1);assert.equal(a.shortData.history[0].type,'used');
});
test('C leading zeros and midnight invalidate previous day',()=>{
  const p=page({},new Date(2027,0,5,23,59).getTime()),a=p.app;
  const r=addShort(a,'2027-01-08');a.verifyShort(r.id,'used');digits(a,'0105');
  p.jump(minute);a.confirmShort();assert.equal(a.shortData.items.length,1);
  digits(a,'0106');a.confirmShort();assert.equal(a.shortData.items.length,0);
});
test('C midnight closes verification when the item is missing',()=>{
  const p=page({},new Date(2027,0,5,23,59).getTime()),a=p.app;
  const r=addShort(a,'2027-01-08');a.verifyShort(r.id,'used');
  assert.equal(a.shortScreen,'verify');a.shortData.items.length=0;
  assert.doesNotThrow(()=>p.jump(minute));
  assert.equal(a.shortScreen,'');
});
test('C late cannot use, correction requires check, undo removes only matching record',()=>{
  const p=page(),a=p.app,r=addShort(a,'2026-12-12');
  processOne(a,r.id,'used');assert.equal(a.shortData.history.length,0);
  processOne(a,r.id,'remove','1212');assert.equal(a.shortData.items.length,1);
  processOne(a,r.id,'remove');assert.equal(a.shortData.history[0].type,'remove');
  a.undoShort();a.undoShort();const b=p.reload().app;
  assert.equal(b.shortData.items.length,1);assert.equal(b.shortData.history.length,0);
});
test('D name only, date change before/after, undo and 5s boundary',()=>{
  const p=page(),a=p.app,r=addShort(a);
  a.shortSaveForm({...r,name:'改名'});assert.equal(a.findShort(r.id).name,'改名');
  a.shortSaveForm({...r,expiryDate:'2027-01-05'});a.confirmShort();
  assert.equal(a.findShort(r.id).expiryDate,r.expiryDate);
  digits(a,'1213');a.confirmShort();
  const h=a.shortData.history[0];assert.equal(h.type,'edit');assert.equal(h.after.expiryDate,'2027-01-05');
  a.undoShort();assert.equal(a.findShort(r.id).expiryDate,r.expiryDate);
  processOne(a,r.id);p.jump(5000);a.undoShort();assert.equal(a.shortData.items.length,0);
});
test('D history filters, 30 calendar dates, active records retained',()=>{
  const p=page(),a=p.app;
  processOne(a,addShort(a,undefined,'甲').id,'used');processOne(a,addShort(a,undefined,'乙').id);
  addShort(a);a.shortHistory('used');assert.ok(!a.el('shortModal').innerHTML.includes('乙'));
  a.shortHistory('scrap');assert.ok(!a.el('shortModal').innerHTML.includes('甲'));
  p.jump(29*dayMs);assert.equal(a.shortData.history.length,2);
  p.jump(dayMs);assert.equal(a.shortData.history.length,0);assert.equal(a.shortData.items.length,1);
});
for(const [time,h,m] of [['18:00',16,59],['18:30',17,29],['20:00',18,59]]){
  test('E aggregated pre-check '+time+' without 18h floor, reload, no extra 30m, new item',()=>{
    const p=shift(h,m,time),a=p.app;addShort(a);addShort(a);assert.deepEqual(p.keys(),[]);
    p.jump(minute);assert.deepEqual(p.keys(),[dueClip]);assert.equal(a.closeState.active,false);
    p.finish();a.hideShort();p.jump(30*minute);assert.equal(p.keys().length,1);
    const q=p.reload();assert.deepEqual(q.keys(),[]);addShort(q.app);assert.deepEqual(q.keys(),[dueClip]);
  });
}
test('E disabled, schedule changes, missed window restart',()=>{
  const p=shift(17,45,null),a=p.app;addShort(a);assert.deepEqual(p.keys(),[]);
  a.closeConfig={enabled:true,time:'18:30'};a.saveAll();
  const q=p.reload();assert.deepEqual(q.keys(),[dueClip]);q.finish();q.app.hideShort();
  q.app.closeConfig.time='18:15';q.app.render();assert.equal(q.keys().length,1);
});
test('E no due, tomorrow and future survive normal clear',()=>{
  const p=shift(17,29),a=p.app;addShort(a,'2026-12-14');p.brew('红茶',120,240);
  p.jump(61*minute);assert.deepEqual(p.keys(),[]);a.confirmAllScrapped();
  assert.equal(a.shortData.items.length,1);assert.equal(a.brewItems.length+a.expiryItems.length,0);
});
test('E closing checks actual list twice, reboot and overdue precedence',()=>{
  const p=shift(17,29),a=p.app;addShort(a,'2026-12-12');a.hideShort();p.finish();addShort(a);
  p.jump(minute);p.finish();p.jump(60*minute);assert.deepEqual(p.keys(),[lateClip,lateClip,lateClip]);
  const b=p.reload().app;b.confirmAllScrapped();assert.ok(b.closeState.active);assert.equal(b.shortScreen,'review');
  processOne(b,b.shortData.items[0].id);b.confirmAllScrapped();assert.ok(b.closeState.active);
  processOne(b,b.shortData.items[0].id);b.confirmAllScrapped();assert.equal(b.closeState.active,false);
});
test('E simultaneous tea wins, short resumes after completion',()=>{
  const p=shift(17,29),a=p.app;addShort(a);const b=p.brew();p.jump(minute);
  assert.deepEqual(p.keys(),[jasmine]);assert.equal(a.shortScreen,'');
  p.finish();a.completeAlarmTask('brew',b.id);assert.deepEqual(p.keys(),[jasmine,dueClip]);
});
test('E high alert preempts short, stale callback ignored',()=>{
  const p=shift(17,30),a=p.app;addShort(a);const token=p.sound.token,b=p.brew('红茶');
  p.jump(minute);p.finish(true,token);assert.equal(a.activeVoice.key,black);
  a.completeAlarmTask('brew',b.id);assert.equal(a.shortScreen,'review');assert.deepEqual(p.keys(),[dueClip,black]);
});

test('E second batch added during speech waits for handoff',()=>{
  const p=shift(17,30),a=p.app;addShort(a);a.hideShort();addShort(a,'2026-12-12');
  assert.deepEqual(p.keys(),[dueClip]);p.finish();
  assert.deepEqual(p.keys(),[dueClip,lateClip]);p.finish(false);assert.equal(p.sound.ringing,false);
});
test('E undo after last closing item blocks final confirmation again',()=>{
  const p=shift(17,20),a=p.app,r=addShort(a);p.jump(70*minute);
  processOne(a,r.id);a.openClosingConfirm();a.undoShort();a.confirmAllScrapped();
  assert.ok(a.closeState.active);assert.equal(a.shortSummary().due,1);assert.equal(a.shortData.history.length,0);
});
test('E service restart with pending closing and changed boot count',()=>{
  const p=shift(17,20),a=p.app;addShort(a);p.jump(70*minute);
  a.closeState.triggeredBootCount=1;a.saveAll();
  const b=p.reload().app;b.AndroidBridge.getBootCount=()=>2;b.readBridgeStartupInfo();b.render();
  assert.ok(b.closeState.active);b.confirmAllScrapped();assert.ok(b.closeState.active);
});
test('E late at midnight cannot use even with new valid code',()=>{
  const p=shift(23,59,null),a=p.app,r=addShort(a);a.verifyShort(r.id,'used');digits(a,'1213');
  p.jump(minute);digits(a,'1214');a.confirmShort();assert.equal(a.shortData.items.length,1);
  assert.equal(a.shortSummary().late,1);assert.deepEqual(p.keys(),[lateClip]);
});
test('F short list never changes brew ball countdown, expiry or final warning',()=>{
  const p=shift(17,29),a=p.app,states=[];a.updateBall=(...args)=>states.push(args);
  p.brew('茉莉',8,240);p.brew('红茶',12,240);a.switchTab('short');addShort(a);
  p.jump(minute);assert.match(states.at(-1)[0],/07:00/);assert.equal(a.expiryItems.length,2);
  p.pearl(4);a.render();assert.ok(a.isUltimatumLocked);assert.equal(a.shortScreen,'');assert.ok(p.sound.ringing);
});

// DEV-006. Dates below use the simulated local day 2026-12-13.
function packaged(a,name='饼干',expiryDate='2026-12-19',productionDate='2026-11-01'){
  a.shortSaveForm({name,category:'packaged',productionDate,expiryDate});
  return a.shortData.items.at(-1);
}
function fakeShortName(a,value){
  const get=a.document.getElementById;
  a.document.getElementById=id=>id==='shortName'?{value}:get(id);
}
function legacyShort(){
  const row={id:32,name:'饼干',openedDate:'2026-12-10',expiryDate:'2026-12-20',
    createdAt:initial-1000,updatedAt:initial,reminderState:{pre:'2026-12-12'}};
  const history=['remove','edit','scrap','used'].map((type,i)=>({
    ...row,id:40+i,itemId:12,day:'2026-12-12',processedAt:initial-dayMs,delta:-8,type,
    ...(type==='edit'?{after:{name:'饼干',openedDate:'2026-12-09',expiryDate:row.expiryDate}}:{})
  }));
  return {seq:43,items:[row],history,damaged:[]};
}
const legacyPage=()=>page({store_short_v1:JSON.stringify(legacyShort())});
test('006-01 opened default and explicit save',()=>{
  const a=page().app;a.shortEdit(0);
  assert.equal(a.shortForm.openedDate,'2026-12-13');assert.equal(a.shortForm.category,'opened');
  const r=addShort(a);assert.equal(r.category,'opened');assert.ok(!('productionDate' in r));
});
test('006-02 production only; handle and verify carry category and dates',()=>{
  const a=page().app,r=packaged(a);assert.equal(r.productionDate,'2026-11-01');
  assert.ok(!('openedDate' in r));a.shortHandle(r.id);
  for(let i=0;i<2;i++){
    const html=a.el('shortModal').innerHTML;assert.match(html,/预包装商品.*生产日期/);assert.doesNotMatch(html,/开封日期/);
    a.verifyShort(r.id,'used');
  }
});
test('006-03 switching preserves name and expiration',()=>{
  const a=page().app;fakeShortName(a,'饼干');a.shortEdit(0);a.shortForm.expiryDate='2026-12-20';
  a.switchShortKind('packaged');assert.equal(a.shortForm.name,'饼干');assert.equal(a.shortForm.expiryDate,'2026-12-20');
  assert.match(a.el('shortModal').innerHTML,/生产日期/);
});
test('006-04 no implicit production date, reject invalid ranges',()=>{
  const a=page().app;fakeShortName(a,'物料');a.shortEdit(0);a.switchShortKind('packaged');
  assert.equal(a.shortForm.productionDate,'');
  for(const d of ['',undefined,'2026-12-14','2026-11-31','2026-12-11'])packaged(a,'商品','2026-12-10',d===undefined?null:d);
  assert.equal(a.shortData.items.length,0);
});
test('006-05 switching either way clears start date',()=>{
  const a=page().app;fakeShortName(a,'物料');a.shortEdit(0);a.switchShortKind('packaged');
  assert.ok(!('openedDate' in a.shortForm));a.shortForm.productionDate='2026-01-01';a.switchShortKind('opened');
  assert.equal(a.shortForm.openedDate,'');assert.ok(!('productionDate' in a.shortForm));
});
test('006-06 historic year and leap month in picker',()=>{
  const a=page().app;fakeShortName(a,'物料');a.shortEdit(0);a.switchShortKind('packaged');a.pickShort('productionDate');
  assert.match(a.el('shortModal').innerHTML,/2016年/);a.changeShortDate(0,2016);a.changeShortDate(1,2);
  a.changeShortDate(2,29);a.acceptShortDate();assert.equal(a.shortForm.productionDate,'2016-02-29');
});
test('006-07 same name different batches',()=>{
  const a=page().app,r=packaged(a),b=addShort(a,'2026-12-19',r.name);
  assert.notEqual(r.id,b.id);processOne(a,r.id);assert.equal(a.shortData.items[0].id,b.id);
});
test('006-08 groups then expiry ascending within group',()=>{
  const a=page().app;packaged(a,'丙','2026-12-14');addShort(a,'2026-12-19','乙');
  packaged(a,'丁');addShort(a,'2026-12-16','甲');assert.match(a.shortRows(false),/开封物料.*甲.*乙.*预包装商品.*丙.*丁/);
});
test('006-09 late then today before future, correct clips',()=>{
  const p=page(),a=p.app;addShort(a,'2026-12-13','今日批');packaged(a,'昨日批','2026-12-12');packaged(a,'未来批');
  assert.match(a.shortRows(false),/需立即处理.*昨日批.*今日批.*未来批/);assert.deepEqual(p.keys(),[lateClip]);
});
test('006-10 urgent batches appear once with text category',()=>{
  const a=page().app;packaged(a,'独立批','2026-12-13');const s=a.shortRows(false);
  assert.equal(s.match(/独立批/g).length,1);assert.match(s,/预包装商品.*今日到期.*生产日期/);
  assert.equal(s.match(/group-header/g).length,1);
});
test('006-11 both kinds stay amber tomorrow',()=>{
  const a=page().app;packaged(a,'甲','2026-12-14');addShort(a,'2026-12-14');
  assert.equal(a.shortRows(false).match(/sStatus soon/g).length,2);assert.equal(a.el('badgeShort').innerHTML,'2');
});
test('006-12 section counts exclude urgent and badge ignores tomorrow with urgent',()=>{
  const a=page().app;addShort(a);packaged(a,'甲','2026-12-13');packaged(a);addShort(a,'2026-12-14');
  assert.deepEqual(a.shortRows(false).match(/\d+ 项/g),['2 项','1 项','1 项']);assert.equal(a.el('badgeShort').innerHTML,'2');
});
test('006-13 v1.4.0 read twice without migration writes, old history and reminders preserved',()=>{
  const p=legacyPage().reload();assert.equal(p.data.store_short_v1,JSON.stringify(legacyShort()));
  assert.equal(JSON.stringify(p.app.shortData),JSON.stringify(legacyShort()));assert.match(p.app.shortRows(false),/开封物料.*饼干/);
  p.app.shortHistory('');assert.match(p.app.el('shortModal').innerHTML,/日期修正.*改为 饼干.*2026-12-09/);
});
test('006-14 legacy conversion requires explicit production date; identity and reminders survive',()=>{
  const p=legacyPage(),a=p.app;fakeShortName(a,'饼干');a.shortEdit(32);a.switchShortKind('packaged');
  a.shortSaveForm(a.shortForm);assert.equal(a.shortCheck,null);assert.equal(a.shortForm.productionDate,'');
  a.shortForm.productionDate='2025-12-01';a.shortSaveForm(a.shortForm);digits(a,'1213');a.confirmShort();
  const r=p.reload().app.findShort(32);assert.equal(r.productionDate,'2025-12-01');assert.ok(!('openedDate' in r));
  assert.equal(r.createdAt,initial-1000);assert.equal(r.reminderState.pre,'2026-12-12');
});
test('006-15 category alone requires code even with equal dates',()=>{
  const a=legacyPage().app,r=a.findShort(32);a.shortSaveForm({...r,category:'packaged',productionDate:r.openedDate});
  assert.equal(a.shortScreen,'verify');digits(a,'0000');a.confirmShort();assert.equal(a.findShort(32),r);
  assert.equal(a.shortData.history.length,4);
});
test('006-16 historical before/after and processing carry independent date fields',()=>{
  const p=page(),a=p.app,r=packaged(a);
  a.shortSaveForm({...r,category:'opened',openedDate:'2026-12-12'});digits(a,'1213');a.confirmShort();
  const h=p.reload().app.shortData.history[0];assert.equal(h.category,'packaged');assert.equal(h.productionDate,r.productionDate);
  assert.equal(h.after.category,'opened');assert.equal(h.after.openedDate,'2026-12-12');assert.ok(!('productionDate' in h.after));
  a.shortHistory('');assert.match(a.el('shortModal').innerHTML,/分类修正.*生产日期.*改为.*开封日期/);
});
test('006-17 undo correction and deletion restore exact packaged row',()=>{
  const a=page().app,r=packaged(a);a.shortSaveForm({...r,productionDate:'2025-02-14'});digits(a,'1213');a.confirmShort();
  a.undoShort();assert.equal(JSON.stringify(a.findShort(r.id)),JSON.stringify(r));
  processOne(a,r.id,'remove');assert.equal(a.shortData.history[0].productionDate,r.productionDate);
  a.undoShort();assert.equal(a.findShort(r.id).category,'packaged');assert.equal(a.shortData.history.length,0);
});
test('006-18 pre-close and closing gate aggregate both groups',()=>{
  const p=shift(17,29),a=p.app,r=addShort(a),b=packaged(a,'商品','2026-12-13');
  p.jump(minute);assert.deepEqual(p.keys(),[dueClip]);assert.match(a.shortRows(true),/开封日期.*生产日期/);
  p.jump(60*minute);a.confirmAllScrapped();assert.ok(a.closeState.active);
  processOne(a,r.id);a.confirmAllScrapped();assert.ok(a.closeState.active);
  processOne(a,b.id);a.confirmAllScrapped();assert.ok(!a.closeState.active);
});
test('006-19 future rows of both kinds survive closing',()=>{
  const p=shift(18,29),a=p.app;packaged(a);addShort(a,'2026-12-14');p.jump(minute);a.confirmAllScrapped();
  assert.deepEqual(Array.from(p.reload().app.shortData.items,r=>r.category),['packaged','opened']);
});
test('006-20 midnight and reload move tomorrow to urgent without duplication',()=>{
  const p=page();packaged(p.app,'物料','2026-12-14');p.jump(dayMs);
  const a=p.reload().app;assert.match(a.shortRows(false),/需立即处理.*预包装商品.*生产日期/);
  assert.equal(a.shortSummary().due,1);assert.equal(a.shortSummary().tomorrow,0);
});
test('006-21 many rows, escaped long name, stable render, full years, empty sections',()=>{
  const p=page(),a=p.app;a.switchTab('short');assert.doesNotMatch(a.shortRows(false),/group-header/);
  for(let i=0;i<100;i++)packaged(a,'<a>'.repeat(20),'2027-01-02');
  const s=a.shortRows(false);assert.match(s,/100 项.*&lt;a&gt;.*2026-11-01.*2027-01-02/);
  assert.doesNotMatch(s,/需立即处理|开封物料/);const cached=a.lastContentSig;p.jump(minute);assert.equal(a.lastContentSig,cached);
});
test('006-22 scroll and DOM replacement cancel touch, fresh tap accepted',()=>{
  const p=page(),a=p.app;let clicks=0;
  const button={tagName:'BUTTON',parentNode:{className:'sUI'},click(){clicks++}};
  const t={clientX:1,clientY:1,identifier:2};
  const send=(k,target,touches)=>p.handlers[k].forEach(f=>f({target,touches,changedTouches:[t],cancelable:true,preventDefault(){}}));
  a.document.elementFromPoint=()=>button;
  send('touchstart',button,[t]);send('touchmove',button,[{...t,clientY:40}]);send('touchend',button,[]);
  a.document.elementFromPoint=()=>({...button});send('touchstart',button,[t]);send('touchend',button,[]);
  assert.equal(clicks,0);a.document.elementFromPoint=()=>button;send('touchstart',button,[t]);send('touchend',button,[]);
  assert.equal(clicks,1);
});

function syrup(a,expiryDate='2026-12-20',name='香草糖浆'){
  a.shortSaveForm({name,category:'syrup',openedDate:'2026-12-10',expiryDate});
  return a.shortData.items.at(-1);
}
test('syrup manual dates, three-way switch and persistence',()=>{
  const p=page(),a=p.app;fakeShortName(a,'榛果');a.shortEdit(0);
  a.switchShortKind('syrup');
  assert.equal(a.shortForm.openedDate,'2026-12-13');assert.equal(a.shortForm.expiryDate,'');
  a.shortForm.openedDate='2026-12-09';a.switchShortKind('opened');a.switchShortKind('syrup');
  assert.equal(a.shortForm.openedDate,'2026-12-09');
  a.switchShortKind('packaged');assert.equal(a.shortForm.productionDate,'');
  a.switchShortKind('syrup');assert.equal(a.shortForm.openedDate,'');
  assert.ok(!('productionDate' in a.shortForm));assert.ok(!a.validShort(a.shortForm));
  Object.assign(a.shortForm,{openedDate:'2026-12-10',expiryDate:'2026-12-25'});
  assert.ok(a.validShort(a.shortForm));a.shortSaveForm(a.shortForm);
  const r=p.reload().app.findShort(1);assert.equal(r.category,'syrup');assert.equal(r.openedDate,'2026-12-10');
});
test('syrup category correction requires MMDD and retains history',()=>{
  const a=page().app,r=addShort(a,'2026-12-24');
  a.shortSaveForm({...r,category:'syrup'});assert.match(a.el('shortModal').innerHTML,/分类修正.*糖浆/);
  digits(a,'1212');a.confirmShort();assert.equal(a.findShort(r.id).category,'opened');
  a.shortKey('清空');digits(a,'1213');a.confirmShort();assert.equal(a.findShort(r.id).category,'syrup');
  a.shortHistory('');assert.match(a.el('shortModal').innerHTML,/分类修正.*糖浆/);
});
for(const days of [7,5])test('syrup visual only at '+days+' days, persisted across reopen and restart',()=>{
  const p=page(),a=p.app;let opens=0;a.AndroidBridge.openPanel=()=>opens++;
  syrup(a,'2026-12-'+(13+days));
  assert.equal(a.shortScreen,'syrupWeek');assert.equal(opens,1);
  assert.match(a.el('shortModal').innerHTML,/风味糖浆效期预告.*香草糖浆.*剩余.*知道了.*查看短保/);
  assert.equal(JSON.parse(p.data.store_short_v1).items[0].reminderState.week,'2026-12-13');
  a.hideShort();a.onPanelShown();p.jump(minute);assert.equal(opens,1);
  assert.equal(a.shortScreen,'');assert.deepEqual(p.keys(),[]);assert.ok(!a.activeVoice && !p.sound.alarm);
  const q=p.reload();assert.equal(q.app.shortScreen,'');assert.deepEqual(q.keys(),[]);
});
test('syrup day 8 waits, then days 6 through 1 quiet even after reload',()=>{
  const p=page(),a=p.app;syrup(a,'2026-12-21');assert.equal(a.shortScreen,'');
  p.jump(dayMs);assert.equal(a.shortScreen,'syrupWeek');a.hideShort();
  for(let left=6;left>=1;left--){
    p.jump(dayMs);const q=p.reload(),b=q.app;
    assert.equal(b.shortScreen,'');assert.equal(b.el('badgeShort').style.display,'none');
    assert.ok(b.shortRows(false).includes('剩余 '+left+' 天'));assert.doesNotMatch(b.shortRows(false),/明日到期|sStatus soon/);
    assert.doesNotMatch(b.shortRows(true),/香草糖浆/);assert.equal(b.shortBlockClosing(),false);
    assert.deepEqual(q.keys(),[]);assert.equal(a.shortScreen,'');
  }
  assert.deepEqual(p.keys(),[]);
});
test('syrup due turns red, joins pre-close voice, closing gate and verification',()=>{
  const p=page(),a=p.app;syrup(a,'2026-12-14');a.hideShort();packaged(a);addShort(a,'2026-12-17','鲜奶');
  p.jump(16*60*minute);
  assert.match(a.shortRows(false),/需立即处理.*香草糖浆.*糖浆.*今日到期.*开封物料.*预包装商品/);
  assert.equal(a.el('badgeShort').style.background,'#DC2626');assert.equal(a.el('badgeShort').innerHTML,'1');
  a.closeConfig={enabled:true,time:'20:00'};p.jump(19*60*minute);
  assert.deepEqual(p.keys(),[dueClip]);assert.ok(a.shortBlockClosing());assert.match(a.shortRows(true),/香草糖浆/);
  a.verifyShort(1,'scrap');digits(a,'1214');a.confirmShort();assert.equal(a.shortBlockClosing(),false);
});
test('syrup overdue uses existing late voice and blocks weekly notices',()=>{
  const p=page(),a=p.app;syrup(a,'2026-12-12','过期批');syrup(a);
  assert.deepEqual(p.keys(),[lateClip]);assert.match(a.shortRows(true),/过期批.*已到期/);
  assert.ok(a.shortBlockClosing());assert.ok(!a.findShort(2).reminderState.week);
});
test('syrup changed expiry resets week only after verification',()=>{
  const p=page(),a=p.app,r=syrup(a);a.hideShort();
  a.shortSaveForm({...r,expiryDate:'2026-12-21'});assert.ok(a.findShort(1).reminderState.week);
  digits(a,'1213');a.confirmShort();assert.ok(!a.findShort(1).reminderState.week);
  p.jump(dayMs);assert.equal(a.shortScreen,'syrupWeek');assert.equal(a.findShort(1).reminderState.week,'2026-12-14');
});
test('syrup waits for modal, busy and closing then merges eligible rows only',()=>{
  const p=page(),a=p.app;a.document.querySelector=()=>({});
  syrup(a);syrup(a,'2026-12-14','焦糖');syrup(a,'2026-12-22','远期');
  assert.equal(a.shortScreen,'');a.document.querySelector=()=>null;
  a.shortEvent(initial,true,false);a.shortEvent(initial,false,true);a.shortEdit(0);p.jump(minute);
  assert.equal(a.shortScreen,'form');assert.ok(a.shortData.items.every(r=>!r.reminderState.week));
  a.hideShort();p.jump(minute);assert.equal(a.shortScreen,'syrupWeek');
  assert.match(a.el('shortModal').innerHTML,/焦糖.*香草糖浆/);assert.doesNotMatch(a.el('shortModal').innerHTML,/远期/);
  assert.equal(a.shortData.items.filter(r=>r.reminderState.week).length,2);assert.deepEqual(p.keys(),[]);
});
test('syrup failed persistence retries after one minute without duplicate popup',()=>{
  const p=page(),a=p.app;a.document.querySelector=()=>({});syrup(a);a.document.querySelector=()=>null;
  const save=a.localStorage.setItem;a.localStorage.setItem=()=>{throw Error('full');};
  p.jump(1000);a.localStorage.setItem=save;p.jump(59000);assert.equal(a.shortScreen,'');
  p.jump(1000);assert.equal(a.shortScreen,'syrupWeek');assert.deepEqual(p.keys(),[]);
});
