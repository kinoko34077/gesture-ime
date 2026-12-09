// Experiment-only Web host adapter; gesture geometry and judgment remain canonical Rust.
const $ = id => document.getElementById(id);
const board = $('board');
const MAX_POINTS = 100000;
const DICT_URL = 'https://raw.githubusercontent.com/skk-dev/dict/0a164e6b990c5eb5b59eb7d8789f08865dc2f644/SKK-JISYO.L';
const active = new Map();
let core, source, profile, surface, layers, layer, pendingLayer, layerStack = [], cols, rows;
let committed = '', reading = '', records = [], dropped = 0, contacts = 0, seq = 0, sessionStart = performance.now(), startISO = new Date().toISOString(), dict = new Map(), dictSource = null, dictGeneration = 0;
const now = () => performance.now() - sessionStart;
function stamp(e) {
  const t = e.timeStamp > 1e12 ? e.timeStamp - performance.timeOrigin : e.timeStamp;
  return Number.isFinite(t) ? t - sessionStart : now();
}
function record(kind, data = {}) {
  if (records.length >= MAX_POINTS) { dropped++; return; }
  records.push({seq: ++seq, kind, observedMs: now(), ...data});
}
function rect(el) {
  const r = el.getBoundingClientRect();
  return {x:r.x,y:r.y,width:r.width,height:r.height};
}
function point(e) {
  return {eventMs:stamp(e),x:e.clientX,y:e.clientY,pressure:e.pressure,width:e.width,height:e.height,
    pointerType:e.pointerType,pointerId:e.pointerId,isPrimary:e.isPrimary};
}
function geometry() {
  return {board:rect(board),viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio,
    visualWidth:window.visualViewport?.width,visualHeight:window.visualViewport?.height},
    keys:[...board.querySelectorAll('[data-entry-id]')].map(k=>({id:k.dataset.entryId,...rect(k)}))};
}
function parseDictionary(buffer) {
  let text;
  try { text = new TextDecoder('utf-8',{fatal:true}).decode(buffer); }
  catch { text = new TextDecoder('euc-jp').decode(buffer); }
  const map = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith(';')) continue;
    const m = /^([ぁ-ゖー]+)\s+\/(.*)\/$/.exec(line);
    if (!m) continue; // ordinary okuri-nasi words only; never evaluate SKK expressions
    const words = m[2].split('/').map(x=>x.split(';')[0]).filter(x=>x && !x.startsWith('('));
    if (words.length) map.set(m[1], [...new Set(words)].slice(0,32));
  }
  if (!map.size) throw Error('辞書に有効な語句がありません');
  return map;
}
async function loadDictionary(file) {
  const gen = ++dictGeneration;
  try {
    let bytes;
    if(file) {
      if(file.size>25_000_000) throw Error('辞書が25MBを超えています');
      bytes=await file.arrayBuffer();
    } else {
      const response=await fetch(DICT_URL,{credentials:'omit',referrerPolicy:'no-referrer'});
      if(!response.ok) throw Error('HTTP '+response.status);
      bytes=await response.arrayBuffer();
    }
    const next=parseDictionary(bytes);
    if(gen!==dictGeneration) return;
    dict=next; dictSource=file?'local SKK file':DICT_URL;
    $('dictionary-status').textContent='簡易かな漢字変換：'+dict.size.toLocaleString()+' 語';
    record('dictionary-ready',{source:dictSource,entries:dict.size});
    renderCandidates();
  } catch(e) {
    if(gen!==dictGeneration) return;
    $('dictionary-status').textContent=(dict.size?'前の辞書を保持：':'漢字辞書未取得・かな入力は可能：')+String(e.message||e);
  }
}
function candidates() {
  if (!reading) return [];
  const out = [], seen = new Set();
  const add=(text,consume)=>{const key=JSON.stringify([text,consume]);if(!seen.has(key)){seen.add(key);out.push({text,consume});}};
  const katakana = reading.replace(/[ぁ-ゖ]/g,c=>String.fromCharCode(c.charCodeAt(0)+96));
  const exact=dict.get(reading)||[];
  exact.slice(0,10).forEach(x=>add(x,reading.length));
  // Prefix selection keeps unconverted suffix; no claim of native phrase prediction.
  for(let n=Math.min(reading.length-1,32);n>=2&&out.length<12;n--){
    const hits=dict.get(reading.slice(0,n));
    if(hits) hits.slice(0,3).forEach(x=>add(x,n));
  }
  add(reading,reading.length); if(katakana!==reading)add(katakana,reading.length);
  return out;
}
function renderCandidates(){
  const region=$('candidates');region.replaceChildren();
  if(!reading){region.textContent='変換候補';return;}
  for(const c of candidates()){
    const b=document.createElement('button');b.type='button';b.textContent=c.text+(c.consume<reading.length?'…':'');
    b.dataset.candidate=c.text;
    b.addEventListener('click',()=>selectCandidate(c));region.append(b);
  }
}
function render(){
  $('committed').textContent=committed;$('reading').textContent=reading;
  $('output').scrollTop=$('output').scrollHeight;
  renderCandidates();
  $('counts').textContent=contacts+' 接触 · '+records.length+' イベント'+(dropped?' · 上限超過 '+dropped+' 件未記録':'');
  $('export').disabled=!core;
}
function selectCandidate(c){
  const before={committed,reading};
  const list=candidates();if(!list.some(x=>x.text===c.text&&x.consume===c.consume))return;
  committed+=c.text;reading=reading.slice(c.consume);
  record('candidate',{before,selected:c,after:{committed,reading}});render();
}
function commitKana(){committed+=reading;reading='';}
function insertText(t){
  for(const ch of t){
    if(/[ぁ-ゖー]/.test(ch))reading+=ch;
    else if(ch===' '&&reading){const first=candidates()[0];if(first){committed+=first.text;reading=reading.slice(first.consume);}}
    else if(ch==='\n'&&reading)commitKana();
    else {commitKana();committed+=ch;}
  }
}
function transform(tableID){
  // Host-side text transform over the exact built-in table, not a new gesture mapping.
  const table=profile.transformTables.find(x=>x.id===tableID);
  const target=reading||committed, chars=Array.from(target), last=chars.at(-1);
  const entry=table?.entries.find(x=>x.from===last)||table?.entries.find(x=>x.reverse&&x.to===last);
  if(!entry)return;
  chars[chars.length-1]=entry.from===last?entry.to:entry.from;
  if(reading)reading=chars.join('');else committed=chars.join('');
}
function applyActions(actions){
  const unsupported=[];
  for(const a of actions){
    const v=a.arguments||{};
    switch(a.actionID){
      case 'text.insert':case 'text.directInsert':if(typeof v.text?.base==='string')insertText(v.text.base);break;
      case 'edit.delete':{let n=Math.max(1,Math.min(100,Math.floor(Number(v.count)||1)));while(n--){if(reading)reading=Array.from(reading).slice(0,-1).join('');else committed=Array.from(committed).slice(0,-1).join('');}break;}
      case 'text.transform':transform(v.table);break;
      case 'conversion.commit':commitKana();break;
      case 'layer.set':pendingLayer=v.layer;break;
      case 'layer.push':layerStack.push(layer);pendingLayer=v.layer;break;
      case 'layer.pop':pendingLayer=layerStack.pop()||'layer.ja';break;
      case 'noop':break;
      default:unsupported.push(a.actionID);
    }
  }
  return unsupported;
}
function showLayer(id){
  const l=layers.find(x=>x.id===id);if(!l)return;
  const parsed=JSON.parse(core.inspect_board(source,id,l.rootBoardId));if(!parsed.ok)throw Error(parsed.error);
  layer=id;surface=parsed.profile;
  const entries=surface.entries,minX=Math.min(...entries.map(e=>e.rect.x)),minY=Math.min(...entries.map(e=>e.rect.y));
  cols=Math.max(...entries.map(e=>e.rect.x+e.rect.width))-minX;
  rows=Math.max(...entries.map(e=>e.rect.y+e.rect.height))-minY;
  board.style.gridTemplateColumns='repeat('+cols+',minmax(0,1fr))';board.style.gridTemplateRows='repeat('+rows+',minmax(0,1fr))';board.replaceChildren();
  for(const e of entries){
    const b=document.createElement('button');b.type='button';b.className='key'+(e.id.startsWith('kana.')&&!e.id.includes('transform')?'':' utility');
    b.dataset.entryId=e.id;b.style.gridColumn=(e.rect.x-minX+1)+' / span '+e.rect.width;b.style.gridRow=(e.rect.y-minY+1)+' / span '+e.rect.height;
    const label=document.createElement('span');label.className='key-label';label.textContent=e.id==='text.enter'?'確定 / 改行':e.id==='text.space'?'変換 / 空白':e.text||e.id;b.append(label);
    b.setAttribute('aria-label',e.accessibilityLabel||e.text||e.id);
    for(const g of e.guides||[]){if(!g.label||!Number.isFinite(g.centerX)||!Number.isFinite(g.centerY))continue;const s=document.createElement('span');s.className='guide';s.textContent=g.label;s.style.left=(50+Math.max(-1.5,Math.min(1.5,g.centerX))*24)+'%';s.style.top=(50+Math.max(-1.5,Math.min(1.5,g.centerY))*24)+'%';b.append(s);}
    b.addEventListener('pointerdown',ev=>down(ev,b,e));
    b.addEventListener('lostpointercapture',ev=>{if(active.has(ev.pointerId))finish(ev,true);});
    board.append(b);
  }
  record('layout',{layer,geometry:geometry()});
}
function down(e,b,entry){
  if(e.button!==0||active.has(e.pointerId))return;
  e.preventDefault();const p=point(e),box=rect(board),key=rect(b);
  const a={id:++contacts,pointerId:e.pointerId,entryId:entry.id,layer,b,start:p,last:p,lastReplay:0,events:[],cellWidth:box.width/cols,cellHeight:box.height/rows};
  record('down',{contactId:a.id,entryId:entry.id,layer,point:p,otherContacts:[...active.values()].map(x=>x.id),board:box,key});
  active.set(e.pointerId,a);b.classList.add('pressed');
  try{b.setPointerCapture(e.pointerId);}catch{}
}
function sample(a,e){
  const p=point(e);record('move',{contactId:a.id,point:p});a.last=p;
  const ms=Math.max(a.lastReplay,Math.round(p.eventMs-a.start.eventMs));
  if(ms-a.lastReplay>=12&&a.events.length<240){
    a.events.push({kind:'move',x:p.x-a.start.x,y:p.y-a.start.y,atMs:ms});a.lastReplay=ms;
  }
}
function move(e){
  const a=active.get(e.pointerId);if(!a)return;e.preventDefault();
  const coalesced=e.getCoalescedEvents?.()||[];
  for(const p of coalesced.length?coalesced:[e])sample(a,p);
}
function finish(e,cancel){
  const a=active.get(e.pointerId);if(!a)return;e.preventDefault();
  const p=point(e),ms=Math.max(a.lastReplay,Math.round(p.eventMs-a.start.eventMs),0);
  record(cancel?'cancel':'up',{contactId:a.id,point:p,otherContacts:[...active.values()].filter(x=>x!==a).map(x=>x.id)});
  active.delete(e.pointerId);if(![...active.values()].some(x=>x.b===a.b))a.b.classList.remove('pressed');
  if(!cancel&&(p.x!==a.start.x||p.y!==a.start.y||a.events.length)){
    a.events.push({kind:'move',x:p.x-a.start.x,y:p.y-a.start.y,atMs:ms});
  }
  if(!cancel)a.events.push({kind:'advance',atMs:ms});
  a.events.push({kind:cancel?'cancel':'up',atMs:ms});
  const before={committed,reading};
  try{
    const script={layerId:a.layer,entryId:a.entryId,cellWidth:a.cellWidth,cellHeight:a.cellHeight,touchDown:{x:0,y:0},startMs:0,events:a.events};
    const r=JSON.parse(core.trace_profile(source,JSON.stringify(script)));if(!r.ok)throw Error(r.error);
    const last=r.trace.samples.at(-1),actions=last.dispatchedActions||[];
    const unsupported=!cancel&&last.terminal==='Committed'?applyActions(actions):[];
    record('result',{contactId:a.id,entryId:a.entryId,layer:a.layer,terminal:last.terminal,candidateEntryId:last.candidateEntryId,actions,unsupported,replay:script,before,after:{committed,reading}});
    if(unsupported.length)$('status').textContent='未対応操作：'+unsupported.join('、');
    else $('status').textContent='入力可能 · 通常フリック計測';
    if(!active.size&&pendingLayer){const next=pendingLayer;pendingLayer=null;showLayer(next);}
  }catch(err){record('error',{contactId:a.id,message:String(err.message||err)});$('status').textContent='判定エラー：'+String(err.message||err);}
  render();
}
window.addEventListener('pointermove',move,{passive:false});
window.addEventListener('pointerup',e=>finish(e,false),{passive:false});
window.addEventListener('pointercancel',e=>finish(e,true),{passive:false});
document.addEventListener('pointerdown',e=>{if(e.target.closest('#candidates button'))record('candidate-down',{point:point(e),label:e.target.textContent});},true);
document.addEventListener('pointerup',e=>{if(e.target.closest('#candidates button'))record('candidate-up',{point:point(e),label:e.target.textContent});},true);
window.addEventListener('resize',()=>{if(core&&layer)record('layout',{layer,geometry:geometry()});});
$('dict-file').addEventListener('change',e=>{if(e.target.files[0])loadDictionary(e.target.files[0]);});
$('export').addEventListener('click',()=>{
  record('export',{activeContacts:[...active.values()].map(x=>x.id)});
  const data={schema:'gesture-ime.flick-log.v1',startedAt:startISO,exportedAt:new Date().toISOString(),clock:'performance.now relative to session start; eventMs uses browser event timestamp',coordinateUnit:'CSS px, viewport',profileId:profile.id,profileVersion:profile.version,dictionarySource:dictSource,contacts,dropped,records,final:{committed,reading}};
  const url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='flick-log-'+startISO.replace(/[:.]/g,'-')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
});
$('reset').addEventListener('click',()=>{
  if(active.size||!confirm('入力と未保存のログを消して、新しい計測を始めますか？'))return;
  committed='';reading='';records=[];contacts=0;dropped=0;seq=0;sessionStart=performance.now();startISO=new Date().toISOString();layerStack=[];pendingLayer=null;showLayer('layer.ja');render();
});
async function boot(){
  try{
    core=await import('./wasm/gesture_ime_core_web.js');await core.default(new URL('./wasm/gesture_ime_core_web_bg.wasm',import.meta.url));
    const res=await fetch('./default-ja.json');if(!res.ok)throw Error('Profile '+res.status);source=await res.text();profile=JSON.parse(source);
    const result=JSON.parse(core.inspect_profile(source));if(!result.ok)throw Error(result.error);layers=result.profile.layers;
    showLayer(result.profile.initialLayerId);$('status').textContent='入力可能 · 通常フリック計測';$('reset').disabled=false;render();
    loadDictionary();
  }catch(e){$('status').textContent='初期化失敗：'+String(e.message||e);core=null;}
}
boot();
