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
