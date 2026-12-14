// Experiment-only Web host adapter; gesture geometry and judgment remain canonical Rust.
const $ = id => document.getElementById(id);
const board = $('board');
const productMode=new URLSearchParams(location.search).get('mode')==='product';
let referenceLayout=true,initialLayerId='layer.ja';
const productProfile=productMode&&parent!==window?new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('StudioからProfileを取得できません')),10000);
  function receive(e){if(e.origin!==location.origin||e.source!==parent||e.data?.kind!=='gesture-ime.input-profile')return;clearTimeout(timer);window.removeEventListener('message',receive);resolve(e.data);}
  window.addEventListener('message',receive);parent.postMessage({kind:'gesture-ime.input-ready'},location.origin);
}):Promise.resolve(null);
const MAX_POINTS = 100000;
// Reference: user screenshot 710×1536; kana board y1018–1393, width 710.
// Geometry and the provisional OSS-inspired threshold are independent parameters.
const REFERENCE=Object.freeze({width:710,boardHeight:375,bottom:143,columnGap:10,rowGap:9,candidateHeight:73});
const calibration={heightScale:1,bottomScale:1,thresholdPx:25};
const HINT_DELAY_MS=90;
const DELETE_BOUNDARY=/[、。！？!?…\n\r]/u;
const isSymbol=t=>/^[\p{P}\p{S}]+$/u.test(t);
let outputDrag=null;
import {MozcConverter, MOZC_SOURCE} from './mozc-converter.js';
import {PredictionIndex} from './prediction-index.js';
let predictionIndex=null;
const active = new Map();
let core, live, source, profile, surface, layers, layer, cols, rows;
let pendingLayers=[];
let committed = '', reading = '', records = [], dropped = 0, contacts = 0, seq = 0, sessionStart = performance.now(), startISO = new Date().toISOString(), dictSource = null;
let caret=0, readingCaret=0, anchor=null, selection=-1, queuedCycles=0, candidateSignature='', candidatePointers=new Map(), candidateDirty=false;
let pendingConfirm=null,draining=false,retainedCandidate=null;
let editRevision=0, reconverting=false;
let conversion = null, candidateReading = '', converted = [], requestedReading = null, conversionTimer = null, conversionBusy = false, conversionGeneration = 0;
const now = () => performance.now() - sessionStart;
const stateSnapshot=()=>({committed,reading,caret,readingCaret,anchor,selectedCandidate:selection});
const range=()=>anchor===null?[caret,caret]:[Math.min(anchor,caret),Math.max(anchor,caret)];
const segmenter=typeof Intl.Segmenter==='function'?new Intl.Segmenter('ja',{granularity:'grapheme'}):null;
function boundaries(s){return segmenter?[...segmenter.segment(s)].map(x=>x.index).concat(s.length):[0,...Array.from(s).reduce((a,c)=>{a.push((a.at(-1)||0)+c.length);return a;},[])];}
const prev=(s,i)=>{const b=boundaries(s);for(let j=b.length-1;j>=0;j--)if(b[j]<i)return b[j];return 0;};
const next=(s,i)=>boundaries(s).find(x=>x>i)??s.length;
const snap=(s,i)=>boundaries(s).reduce((a,b)=>Math.abs(b-i)<Math.abs(a-i)?b:a,0);
function clearSelection(){selection=-1;queuedCycles=0;retainedCandidate=null;}
function changed(){editRevision++;clearSelection();}
function replaceCommitted(t){const [lo,hi]=range();committed=committed.slice(0,lo)+t+committed.slice(hi);caret=lo+t.length;anchor=null;}
function insertReading(t){reading=reading.slice(0,readingCaret)+t+reading.slice(readingCaret);readingCaret+=t.length;}
function selected(){return candidates()[selection]||(retainedCandidate?.reading===reading?retainedCandidate.candidate:null);}
function moveCaret(offset){
  const before=stateSnapshot();
  clearSelection();editRevision++;
  let n=Math.max(-100,Math.min(100,Math.trunc(Number(offset)||0)));
  while(n){const sign=Math.sign(n);if(reading){readingCaret=sign<0?prev(reading,readingCaret):next(reading,readingCaret);}
    else caret=sign<0?prev(committed,caret):next(committed,caret);n-=sign;}
  record('cursor',{before,offset,after:stateSnapshot()});
}
function textWithCaret(el,t,i,markCaret){
  el.replaceChildren(document.createTextNode(t.slice(0,i)));
  if(markCaret){const cursor=document.createElement('span');cursor.className='text-caret';cursor.setAttribute('aria-hidden','true');el.append(cursor);}
  el.append(document.createTextNode(t.slice(i)));
}
function renderText(){
  const [lo,hi]=range(), prefix=committed.slice(0,caret), tail=committed.slice(caret);
  const c=$('committed'),r=$('reading'),s=$('suffix');
  if(!reading&&lo!==hi){
    c.textContent=committed.slice(0,lo);const mark=document.createElement('mark');mark.textContent=committed.slice(lo,hi);c.append(mark);
    r.textContent='';s.textContent=committed.slice(hi);
  }else{
    textWithCaret(c,prefix,prefix.length,!reading);
    const preview=selected();
    const t=preview?preview.text+reading.slice(preview.consume):reading;
    textWithCaret(r,t,preview?t.length:readingCaret,!!reading);
    s.textContent=tail;
  }
  $('select-range').classList.toggle('selected-control',anchor!==null);
  for(const id of ['cursor-left','cursor-right','select-range'])$(id).disabled=!!pendingConfirm;
  const enter=board.querySelector('[data-entry-id="text.enter"] .key-label'),space=board.querySelector('[data-entry-id="text.space"] .key-label');
  if(referenceLayout){if(enter)enter.textContent=reading?'確定':'改行';if(space)space.textContent=reading?'変換':'空白';}
  $('reconvert').disabled=!!reading||lo===hi||!conversion?.ready||reconverting;
  const output=$('output'),target=output.querySelector('.text-caret,mark');
  if(target){const box=output.getBoundingClientRect(),r=target.getBoundingClientRect();if(r.top<box.top+6)output.scrollTop+=r.top-box.top-6;else if(r.bottom>box.bottom-6)output.scrollTop+=r.bottom-box.bottom+6;}
}
function outputTap(e,method='text-tap'){
  if(e.button!==0&&!outputDrag)return;
  if(pendingConfirm)return;
  const output=$('output');
  const pos=document.caretPositionFromPoint?.(e.clientX,e.clientY);
  const r=pos?null:document.caretRangeFromPoint?.(e.clientX,e.clientY);
  const node=pos?.offsetNode||r?.startContainer,offset=pos?.offset??r?.startOffset;
  if(!node||!output.contains(node))return;
  const el=(node.nodeType===Node.ELEMENT_NODE?node:node.parentElement)?.closest('#committed,#reading,#suffix');if(!el)return;
  const local=document.createRange();local.selectNodeContents(el);local.setEnd(node,offset);
  const i=local.toString().length,before=stateSnapshot();
  if(el.id==='reading'&&reading){const c=selected();const mapped=c?(i<=c.text.length?c.consume:c.consume+i-c.text.length):i;clearSelection();readingCaret=snap(reading,mapped);}
  else if(!reading){const [lo,hi]=range();caret=snap(committed,Math.min(committed.length,(el.id==='suffix'?(lo!==hi?hi:caret):0)+i));}
  else{
    // An explicit caret move outside the preedit is a request to leave it,
    // not a side effect of punctuation or a mode change. Preserve every character.
    const oldCaret=caret,raw=reading.length,candidate=selected(),shown=candidate?candidate.text.length+raw-candidate.consume:raw;
    const target=el.id==='suffix'?oldCaret+shown+i:i;
    commitKana();caret=snap(committed,Math.min(target,committed.length));anchor=null;
    record('composition-exit',{reason:'explicit-caret-move',before,after:stateSnapshot()});
  }
  editRevision++;record('cursor',{method,before,after:stateSnapshot()});render();
}

function stamp(e) {
  const t = e.timeStamp > 1e12 ? e.timeStamp - performance.timeOrigin : e.timeStamp;
  return Number.isFinite(t) ? t - sessionStart : now();
}
function record(kind, data = {}) {
  if(productMode)return;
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
function applyCalibration(){
  const w=Math.min(innerWidth,540),h=window.visualViewport?.height||innerHeight;
  const scale=w/REFERENCE.width,style=document.documentElement.style;
  style.setProperty('--key-board-height',Math.min(REFERENCE.boardHeight*scale*calibration.heightScale,h*.46)+'px');
  style.setProperty('--key-bottom',Math.min(REFERENCE.bottom*scale*calibration.bottomScale,h*.2)+'px');
  style.setProperty('--key-col-gap',REFERENCE.columnGap*scale+'px');
  style.setProperty('--key-row-gap',REFERENCE.rowGap*scale+'px');
  style.setProperty('--candidate-height',REFERENCE.candidateHeight*scale+'px');
  $('height-value').textContent=Math.round(calibration.heightScale*100)+'%';
  $('bottom-value').textContent=Math.round(Math.min(REFERENCE.bottom*scale*calibration.bottomScale,h*.2))+'px';
  $('threshold-value').textContent=calibration.thresholdPx+'px';
}
function geometry() {
  return {board:rect(board),calibration:{...calibration,reference:'simeji-screenshot-710x1536',normalKanaBoundary:'isotropic physical CSS px; canonical Rust'},viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio,screenWidth:screen.width,screenHeight:screen.height,
    visualWidth:window.visualViewport?.width,visualHeight:window.visualViewport?.height,visualOffsetTop:window.visualViewport?.offsetTop,visualOffsetLeft:window.visualViewport?.offsetLeft},
    keys:[...board.querySelectorAll('[data-entry-id]')].map(k=>({id:k.dataset.entryId,...rect(k)}))};
}
function kanaCandidates() {
  if (!reading) return [];
  const katakana = reading.replace(/[ぁ-ゖ]/g,c=>String.fromCharCode(c.charCodeAt(0)+96));
  return [...new Set([reading,katakana])].map(text=>({text,consume:reading.length,source:'kana'}));
}
function candidates() {
  if (!reading) return [];
  const seen = new Set();
  const retained=retainedCandidate?.reading===reading?[retainedCandidate.candidate]:[];
  return [...retained,...(candidateReading===reading?converted:[]),...kanaCandidates()].filter(c=>{
    const key=JSON.stringify([c.text,c.consume]);if(seen.has(key))return false;seen.add(key);return true;
  });
}
function scheduleConversion() {
  if (!conversion?.ready || requestedReading===reading) return;
  requestedReading=reading;
  const generation=++conversionGeneration;
  candidateReading='';converted=[];selection=-1;
  clearTimeout(conversionTimer);
  if(!reading) return;
  conversionTimer=setTimeout(()=>requestConversion(generation),25);
}
async function requestConversion(generation) {
  if(generation!==conversionGeneration||!reading||conversionBusy||!conversion?.ready)return;
  conversionBusy=true;
  const input=reading, start=now();
  try {
    const detail=await conversion.convertDetailed(input),normal=detail.candidates;
    const suggested=predictionIndex?.suggest(input,Array.isArray(detail.segments)&&detail.segments.every(s=>s?.key&&s.candidates?.length)?detail.segments:[])||[];
    const result=[...normal.slice(0,3),...suggested,...normal.slice(3)];
    if(generation!==conversionGeneration||reading!==input)return;
    converted=result;candidateReading=input;
    if(retainedCandidate?.reading===reading)selection=0;
    if(queuedCycles){const count=candidates().length;selection=count?(selection+queuedCycles)%count:-1;queuedCycles=0;}
    record('candidates-presented',{reading:input,candidates:candidates(),elapsedMs:now()-start,engine:dictSource});
    if(pendingConfirm&&pendingConfirm.reading===input)finishPendingConfirm('converted');
    renderText();renderCandidates();
  } catch(e) {
    if(generation===conversionGeneration){$('dictionary-status').textContent='Mozc変換エラー：'+String(e.message||e);candidateReading=input;converted=[];if(retainedCandidate?.reading===reading)selection=0;if(pendingConfirm)finishPendingConfirm('fallback');renderText();renderCandidates();}
  } finally {
    conversionBusy=false;
    if(generation!==conversionGeneration&&reading&&conversion?.ready)requestConversion(conversionGeneration);
  }
}
async function loadConversion() {
  // Same-origin static lexicon; failure does not stop normal Mozc conversion.
  fetch('./vendor/mozc/prediction-index.json').then(r=>{if(!r.ok)throw Error('lexicon '+r.status);return r.json();}).then(data=>{predictionIndex=new PredictionIndex(data);record('prediction-ready',{revision:predictionIndex.revision});$('prediction-status').textContent='辞書予測・補正候補 使用可能';if(reading&&!selected()&&!pendingConfirm){requestedReading=null;scheduleConversion();render();}}).catch(e=>{$('prediction-status').textContent='辞書予測なし（通常変換は利用可能）';record('prediction-error',{message:String(e.message||e)});});
  try {
    conversion=new MozcConverter(progress=>{
      $('dictionary-status').textContent='Mozc辞書を読込中… '+(progress.total?Math.round(progress.loaded/progress.total*100)+'%':Math.round(progress.loaded/1000000)+' MB');
    });
    await conversion.init();
    dictSource=MOZC_SOURCE;
    $('dictionary-status').textContent='Mozc変換 使用可能';
    record('dictionary-ready',{source:dictSource});
    requestedReading=null;scheduleConversion();renderText();renderCandidates();
  } catch(e) {
    $('dictionary-status').textContent='Mozcを起動できません。かな入力のみ：'+String(e.message||e);
    record('dictionary-error',{message:String(e.message||e)});
  }
}
function renderCandidates(){
  const region=$('candidates'),list=candidates();
  // Do not flash kana-only candidates between two successful Mozc responses.
  // Keep old text visible while pending, but never allow a stale tap to commit.
  if(candidatePointers.size){candidateDirty=true;return;}
  const pending=!!reading&&!!conversion?.ready&&candidateReading!==reading;
  region.setAttribute('aria-busy',String(pending));
  if(pending){
    candidateSignature='';
    for(const node of region.querySelectorAll('.candidate-selected')){node.classList.remove('candidate-selected');node.setAttribute('aria-pressed','false');}
    return;
  }
  const signature=JSON.stringify([reading,list,selection]);
  if(signature===candidateSignature)return;
  candidateSignature=signature;
  if(!reading){if(region.querySelector('button')||region.textContent!=='変換候補')region.textContent='変換候補';region.dataset.reading='';return;}
  const oldScroll=region.scrollLeft, sameReading=region.dataset.reading===reading;
  const available=new Map([...region.querySelectorAll('button')].map(b=>[b.dataset.identity,b]));
  // Stable keyed reconciliation: reuse equal candidate elements and only move
  // those whose order actually changes. No blank intermediate frame.
  for(const node of [...region.childNodes])if(node.nodeType===Node.TEXT_NODE)node.remove();
  const wanted=new Set();
  for(const [i,c] of list.entries()){
    const identity=JSON.stringify([c.text,c.consume]);wanted.add(identity);
    let b=available.get(identity);
    if(!b){
      b=document.createElement('button');b.type='button';b.dataset.identity=identity;b.dataset.candidate=c.text;b.dataset.consume=String(c.consume);
      const text=document.createElement('span');text.className='candidate-text';text.textContent=c.text;b.append(text);
    }
    let part=b.querySelector('.candidate-range');
    const tag=c.source==='prediction'?'予測':c.source==='correction'?'補正':c.consume<reading.length?'先頭'+c.consume+'字':'';
    if(tag){if(!part){part=document.createElement('small');part.className='candidate-range';b.append(part);}part.textContent=tag;}
    else part?.remove();
    b.classList.toggle('candidate-selected',i===selection);b.setAttribute('aria-pressed',String(i===selection));
    b.setAttribute('aria-label',c.text+(tag?'、'+tag:c.consume<reading.length?'、先頭'+c.consume+'字を変換':'、全文を変換'));
    const expectedReading=reading;b.dataset.reading=expectedReading;b.onclick=()=>selectCandidate(c,expectedReading);
    if(region.children[i]!==b)region.insertBefore(b,region.children[i]||null);
  }
  for(const b of [...region.querySelectorAll('button')])if(!wanted.has(b.dataset.identity))b.remove();
  region.dataset.reading=reading;
  region.scrollLeft=sameReading?oldScroll:0;
  if(selection>=0){const b=region.children[selection];if(b){const left=b.offsetLeft-region.offsetLeft;region.scrollLeft=Math.max(0,Math.min(region.scrollLeft,left),left+b.offsetWidth-region.clientWidth);}}
}
function render(){
  scheduleConversion();renderText();renderCandidates();
  $('counts').textContent=contacts+' 接触 · '+records.length+' イベント'+(dropped?' · 上限超過 '+dropped+' 件未記録':'');
  $('export').disabled=!core||!!pendingConfirm;
  $('reset').disabled=!core||!!pendingConfirm;
}
function commitCandidate(c,method){
  const before=stateSnapshot();
  replaceCommitted(c.text);reading=reading.slice(c.consume);readingCaret=reading.length;
  changed();record('candidate',{before,selected:c,method,after:stateSnapshot()});
}
function selectCandidate(c,expectedReading){
  if(pendingConfirm||expectedReading!==reading||(conversion?.ready&&candidateReading!==reading)||!candidates().some(x=>x.text===c.text&&x.consume===c.consume)){record('candidate-stale-rejected',{expectedReading,reading,selected:c});return;}
  commitCandidate(c,'tap');render();
}
function cycleCandidate(){
  if(!reading){replaceCommitted(' ');changed();return;}
  if(conversion?.ready&&candidateReading!==reading){
    queuedCycles++;record('candidate-cycle',{reading,queued:true,count:queuedCycles});scheduleConversion();return;
  }
  const list=candidates();if(!list.length)return;
  selection=(selection+1)%list.length;editRevision++;
  record('candidate-cycle',{reading,index:selection,selected:list[selection]});
}
function confirmKana(){
  const c=selected();
  if(c){commitCandidate(c,'confirm');return;}
  if(reading){replaceCommitted(reading);reading='';readingCaret=0;changed();}
}
function commitKana(){
  confirmKana();
  if(reading){replaceCommitted(reading);reading='';readingCaret=0;changed();}
}
// A conversion-key press queued while Mozc is pending must not be lost if
// Enter follows immediately. Preserve subsequent key actions in order until
// the requested result arrives; bound the wait and record explicit fallback.
function beginPendingConfirm(){
  const transaction={reading,queue:[],timer:null};
  pendingConfirm=transaction;
  transaction.timer=setTimeout(()=>{if(pendingConfirm===transaction)finishPendingConfirm('timeout');},300);
  record('confirm-pending',{reading,queuedCycles});
}
function finishPendingConfirm(outcome){
  const p=pendingConfirm;if(!p)return;
  clearTimeout(p.timer);pendingConfirm=null;
  const before=stateSnapshot();
  confirmKana();record('confirm-resolved',{outcome,before,after:stateSnapshot(),deferredBatches:p.queue.length});
  draining=true;
  try{for(const op of p.queue){if(pendingConfirm)pendingConfirm.queue.push(op);else op();}}
  finally{draining=false;flushLayer();render();}
}
function appendSymbol(t){
  const old=reading,c=selected(),position=readingCaret;
  changed();insertReading(t);
  // Preserve a selected conversion without committing it. Insertion in the
  // converted prefix itself invalidates the choice; insertion after it does not.
  if(c&&position>=c.consume){
    const candidate=position===old.length&&c.consume===old.length?{text:c.text+t,consume:reading.length,source:'retained'}:{...c,source:'retained'};
    retainedCandidate={reading,candidate};selection=0;
  }
}
function insertText(t){
  for(const ch of t){
    if(ch===' '){cycleCandidate();continue;}
    if(ch==='\n'&&reading){confirmKana();continue;}
    if(/[ぁ-ゖー]/.test(ch)){
      if(selected())confirmKana();
      if(!reading&&anchor!==null)replaceCommitted('');
      changed();insertReading(ch);
    }else if(reading&&isSymbol(ch)){appendSymbol(ch);}
    else{commitKana();changed();replaceCommitted(ch);}
  }
}
function deleteToBoundary(){
  const before=stateSnapshot();changed();
  if(!reading&&anchor!==null&&anchor!==caret)replaceCommitted('');
  else{
    const t=reading||committed,i=reading?readingCaret:caret;
    let from=i;
    // Delete back to the nearest preceding punctuation or newline, retaining it.
    // If immediately after a boundary, delete that boundary, then the previous run.
    if(from>0&&DELETE_BOUNDARY.test(t.slice(prev(t,from),from)))from=prev(t,from);
    while(from>0&&!DELETE_BOUNDARY.test(t.slice(prev(t,from),from)))from=prev(t,from);
    const updated=t.slice(0,from)+t.slice(i);
    if(reading){reading=updated;readingCaret=from;}else{committed=updated;caret=from;anchor=null;}
  }
  record('delete-boundary',{before,after:stateSnapshot()});
}
function deleteText(count){
  changed();
  let n=Math.max(1,Math.min(100,Math.floor(Number(count)||1)));
  while(n--){
    if(reading){const i=prev(reading,readingCaret);reading=reading.slice(0,i)+reading.slice(readingCaret);readingCaret=i;}
    else if(anchor!==null&&anchor!==caret)replaceCommitted('');
    else{anchor=null;const i=prev(committed,caret);committed=committed.slice(0,i)+committed.slice(caret);caret=i;}
  }
}
async function reconvertSelection(){
  const [lo,hi]=range();if(reading||lo===hi||!conversion?.ready||reconverting)return;
  const text=committed.slice(lo,hi),rev=editRevision,before=stateSnapshot();
  reconverting=true;renderText();
  try{
    const result=await conversion.reconvert(text);
    if(editRevision!==rev||!result?.reading||!result.candidates.length)return;
    replaceCommitted('');reading=result.reading;readingCaret=reading.length;changed();
    conversionGeneration++;clearTimeout(conversionTimer);requestedReading=reading;candidateReading=reading;
    converted=[...result.candidates];
    if(!converted.some(c=>c.text===text&&c.consume===reading.length))converted.push({text,consume:reading.length,source:'original'});
    record('reconversion',{before,source:text,after:stateSnapshot(),candidates:converted});
  }catch(e){$('dictionary-status').textContent='再変換エラー：'+String(e.message||e);}
  finally{reconverting=false;render();}
}
function transform(tableID){
  const table=profile.transformTables.find(x=>x.id===tableID);
  const target=reading||committed, index=reading?readingCaret:caret, i=prev(target,index);
  const last=target.slice(i,index);
  const entry=table?.entries.find(x=>x.from===last)||table?.entries.find(x=>x.reverse&&x.to===last);
  if(!entry)return;
  const value=entry.from===last?entry.to:entry.from;
  changed();
  const updated=target.slice(0,i)+value+target.slice(index);
  if(reading){reading=updated;readingCaret=i+value.length;}else{committed=updated;caret=i+value.length;}
}
function resolvedTransform(v){
  const target=reading||committed,index=reading?readingCaret:caret;
  if(typeof v.matchedSource!=='string'||!v.matchedSource||typeof v.replacement!=='string'||!target.slice(0,index).endsWith(v.matchedSource)){record('transform-stale',{...v});return;}
  const i=index-v.matchedSource.length,updated=target.slice(0,i)+v.replacement+target.slice(index);changed();
  if(reading){reading=updated;readingCaret=i+v.replacement.length;}else{committed=updated;caret=i+v.replacement.length;}
}
function deferActions(actions){pendingConfirm.queue.push(()=>{const before=stateSnapshot(),unsupported=applyActions(actions);record('deferred-actions',{actions,unsupported,before,after:stateSnapshot(),stillDeferred:!!pendingConfirm});});}
function applyActions(actions){
  if(pendingConfirm){deferActions(actions);return [];}
  const unsupported=[];
  for(const [index,a] of actions.entries()){
    const v=a.arguments||{};
    switch(a.actionID){
      case 'text.insert':{
        const t=typeof v.text==='string'?v.text:v.text?.base;
        if(t==='\n'&&reading&&queuedCycles&&conversion?.ready&&candidateReading!==reading){beginPendingConfirm();if(index+1<actions.length)deferActions(actions.slice(index+1));return unsupported;}
        if(typeof t==='string')insertText(t);break;
      }
      case 'text.directInsert':{const t=typeof v.text==='string'?v.text:v.text?.base;if(typeof t==='string'){if(reading&&isSymbol(t)&&!layer.startsWith('layer.utility.')){appendSymbol(t);}else{commitKana();replaceCommitted(t);changed();}}break;}
      case 'logger.deleteBoundary':deleteToBoundary();break;
      case 'edit.delete':deleteText(v.count);break;
      case 'cursor.move':moveCaret(v.offset);break;
      case 'text.transform':transform(v.table);break;
      case 'logger.transformResolved':resolvedTransform(v);break;
      case 'conversion.commit':if(queuedCycles&&conversion?.ready&&candidateReading!==reading){beginPendingConfirm();if(index+1<actions.length)deferActions(actions.slice(index+1));return unsupported;}confirmKana();break;
      case 'layer.set':pendingLayers.push(['set',v.layer]);break;
      case 'layer.push':pendingLayers.push(['push',v.layer]);break;
      case 'layer.pop':pendingLayers.push(['pop','']);break;
      case 'noop':break;
      default:unsupported.push(a.actionID);
    }
  }
  return unsupported;
}
function syncContext(){
  live.context(reading?reading.slice(0,readingCaret):committed.slice(0,caret),!!reading,!!reading&&candidates().length>0);
}
function flushLayer(){
  if(active.size||pendingConfirm||draining||!live)return;
  try{
    syncContext();let s;
    for(const [operation,id] of pendingLayers.splice(0))s=JSON.parse(live.layer(operation,id));
    s=s||JSON.parse(live.surface());
    // Refresh only when canonical presentation or layer changed (Shift, etc.).
    if(!surface||JSON.stringify(s)!==JSON.stringify(surface))showLayer(s.layerId,s);
  }catch(e){record('runtime-layer-error',{message:String(e.message||e)});}
}
function showLayer(id,resolved=null){
  const l=layers.find(x=>x.id===id);if(!l)return;
  layer=id;surface=resolved||JSON.parse(live.surface());
  const entries=surface.entries,minX=Math.min(...entries.map(e=>e.rect.x)),minY=Math.min(...entries.map(e=>e.rect.y));
  cols=Math.max(...entries.map(e=>e.rect.x+e.rect.width))-minX;
  rows=Math.max(...entries.map(e=>e.rect.y+e.rect.height))-minY;
  board.style.gridTemplateColumns='repeat('+cols+',minmax(0,1fr))';board.style.gridTemplateRows='repeat('+rows+',minmax(0,1fr))';board.replaceChildren();
  for(const e of entries){
    const b=document.createElement('button');b.type='button';b.className='key'+(/^(kana\.(?!transform)|num\.|alpha\.(?!shift)|sym\.|punctuation)/.test(e.id)?'':' utility');
    b.dataset.entryId=e.id;if(e.id==='mode.symbols'&&id==='layer.symbols'||e.id==='mode.numbers'&&id==='layer.numbers'||e.id==='mode.alpha'&&id==='layer.ja'||e.id==='mode.hira'&&id==='layer.alpha')b.classList.add('mode-current');b.style.gridColumn=(e.rect.x-minX+1)+' / span '+e.rect.width;b.style.gridRow=(e.rect.y-minY+1)+' / span '+e.rect.height;
    const label=document.createElement('span');label.className='key-label';label.textContent=referenceLayout?(e.id==='text.enter'?'確定 / 改行':e.id==='text.space'?'変換 / 空白':e.id==='punctuation'?'、。?!':e.text||e.id):e.text||e.id;b.append(label);
    b.setAttribute('aria-label',e.accessibilityLabel||e.text||e.id);
    const guides=(e.guides||[]).filter(g=>g.label&&Number.isFinite(g.centerX)&&Number.isFinite(g.centerY)&&(g.centerX||g.centerY));
    // Kana keeps directional legends; other layers show a compact unordered-by-geometry sublabel row.
    if(id==='layer.ja'&&/^kana\.(?!transform)/.test(e.id)){
      for(const g of guides){const s=document.createElement('span');s.className='guide';s.textContent=g.label;s.style.left=(50+Math.max(-1.5,Math.min(1.5,g.centerX))*24)+'%';s.style.top=(50+Math.max(-1.5,Math.min(1.5,g.centerY))*24)+'%';b.append(s);}
    }else if(guides.length&&!e.id.startsWith('edit.')&&!e.id.startsWith('text.')){
      const s=document.createElement('span');s.className='sub-legend';s.textContent=[...new Set(guides.map(g=>g.label))].join(' ');b.classList.add('has-sub');b.append(s);
    }
    b.addEventListener('lostpointercapture',ev=>{if(active.has(ev.pointerId))finish(ev,true);});
    board.append(b);
  }
  record('layout',{layer,geometry:geometry()});
}
function replayScript(a,events){return {layerId:a.layer,entryId:a.entryId,cellWidth:a.cellWidth,cellHeight:a.cellHeight,touchDown:{x:0,y:0},startMs:0,events};}
function previewContact(a,advance=false){
  if(!active.has(a.pointerId))return;
  try{
    const last=a.snapshot;if(!last||last.terminal)return;
    const s=last.surface,rootId=layers.find(l=>l.id===a.layer)?.rootBoardId;
    if(s.boardId===rootId){if(a.popup)a.popup.hidden=true;a.hintBoard=null;return;}
    // Ordinary fast taps do not need a full popup. Stage 2 is immediate.
    if(!a.popup&&last.stageDepth<2&&!advance&&now()-a.start.eventMs<HINT_DELAY_MS)return;
    if(!a.popup){
      a.popup=document.createElement('div');a.popup.className='flick-hint';a.popup.setAttribute('aria-hidden','true');a.popup.dataset.contactId=a.id;document.body.append(a.popup);
    }
    const popup=a.popup;popup.hidden=false;
    // Update content/geometry only at a real Board transition, not for every
    // candidate change. This avoids DOM recreation and repositioning flicker.
    if(a.hintBoard!==s.boardId){
      a.hintBoard=s.boardId;a.hintAnchor={x:a.start.x+last.visualOrigin.x,y:a.start.y+last.visualOrigin.y};
      popup.dataset.boardId=s.boardId;popup.dataset.stageDepth=String(last.stageDepth);popup.replaceChildren();
      const badge=document.createElement('span');badge.className='hint-stage';badge.textContent='Stage '+Math.max(1,last.stageDepth);popup.append(badge);
      const grid=document.createElement('div');grid.className='hint-grid';
      const minX=Math.min(...s.entries.map(e=>e.rect.x)),minY=Math.min(...s.entries.map(e=>e.rect.y));
      const maxX=Math.max(...s.entries.map(e=>e.rect.x+e.rect.width)),maxY=Math.max(...s.entries.map(e=>e.rect.y+e.rect.height));
      grid.style.gridTemplateColumns='repeat('+Math.max(1,maxX-minX)+',1fr)';grid.style.gridTemplateRows='repeat('+Math.max(1,maxY-minY)+',1fr)';
      for(const e of s.entries){
        const item=document.createElement('span');item.className='hint-cell';item.dataset.entryId=e.id;
        item.textContent=e.text||e.id;
        item.style.gridColumn=(e.rect.x-minX+1)+' / span '+e.rect.width;item.style.gridRow=(e.rect.y-minY+1)+' / span '+e.rect.height;grid.append(item);
      }
      popup.append(grid);
      const v=window.visualViewport,w=v?.width||innerWidth,h=v?.height||innerHeight;
      const x=a.hintAnchor.x,y=a.hintAnchor.y;const size=Math.min(180,Math.max(110,a.key.width*2.35),w-12);
      popup.style.width=size+'px';popup.style.left=Math.max(6,Math.min(w-size-6,x-size/2))+'px';
      popup.style.top=Math.max(4,Math.min(h-popup.offsetHeight-4,y-popup.offsetHeight/2))+'px';
    }
    const target=last.currentEndpointEntryId||last.candidateEntryId;
    for(const item of popup.querySelectorAll('.hint-cell'))item.classList.toggle('hint-active',item.dataset.entryId===target);
  }catch(err){if(!a.hintFailed){a.hintFailed=true;record('hint-error',{contactId:a.id,message:String(err.message||err)});}}
}
function queueHint(a){if(a.hintFrame)return;a.hintFrame=requestAnimationFrame(()=>{a.hintFrame=0;previewContact(a);});}
function dispatchRuntime(a,snapshot,kind,elapsedMs){
  const effects=snapshot.dispatches||[],actions=effects.map(d=>d.kind==='CompositionTailTransform'?{actionID:'logger.transformResolved',arguments:{table:d.tableId,matchedSource:d.matchedSource,replacement:d.replacement}}:{actionID:d.actionID,arguments:d.arguments||{}});
  const before=stateSnapshot();const unsupported=actions.length?applyActions(actions):[];
  a.actions.push(...actions);a.runtimeDispatches.push(...effects);a.unsupported.push(...unsupported);
  if(actions.length)record('runtime-dispatch',{contactId:a.id,event:kind,atMs:snapshot.atMs,elapsedMs,actions,effects,unsupported,before,after:stateSnapshot()});
  return actions.length;
}
function runtimeStep(a,kind,x,y,atMs){
  if(pendingConfirm){pendingConfirm.queue.push(()=>{if(!a.failed)try{if(runtimeStep(a,kind,x,y,atMs))render();}catch(err){a.failed=true;record('runtime-error',{contactId:a.id,message:String(err.message||err)});}});return 0;}
  syncContext();const appliedMs=Math.max(a.runtimeMs||0,Math.round(atMs),0),start=performance.now();
  const s=JSON.parse(live.event(a.id,kind,x,y,appliedMs));const elapsedMs=performance.now()-start;
  a.runtimeMs=appliedMs;a.snapshot=s;
  record('runtime-event',{contactId:a.id,event:kind,x,y,atMs:appliedMs,requestedMs:atMs,elapsedMs,boardId:s.boardId,stageDepth:s.stageDepth,candidateEntryId:s.candidateEntryId,endpoint:s.currentEndpointEntryId});
  return dispatchRuntime(a,s,kind,elapsedMs);
}
function advanceContact(a){
  if(!active.has(a.pointerId)||a.failed)return;
  try{if(runtimeStep(a,'advance',0,0,now()-a.start.eventMs))render();queueHint(a);}
  catch(err){a.failed=true;record('runtime-error',{contactId:a.id,message:String(err.message||err)});}
}
function down(e,b,entry,hitSource='key'){
  if(e.button!==0||active.has(e.pointerId))return;
  e.preventDefault();const p=point(e),box=rect(board),key=rect(b);
  // Logical Profile cell pitch, not the width of a two-cell physical key.
  const css=getComputedStyle(board),colPitch=parseFloat(css.gridTemplateColumns)+parseFloat(css.columnGap),rowPitch=parseFloat(css.gridTemplateRows)+parseFloat(css.rowGap);
  // Profile rect coordinates are half-cell atoms; canonical BoardCandidateV3
  // divides authored centers by two. One logical cell is TWO grid pitches.
  const gridAtom={width:colPitch||box.width/cols,height:rowPitch||box.height/rows};
  const logicalCell={width:2*gridAtom.width,height:2*gridAtom.height};
  // All ten normal Kana keys have four cardinal targets at radius 1 logical cell.
  // Supply a square reference cell to the SAME Rust classifier, so 45-degree
  // boundaries are physical rather than distorted by a short/wide key.
  // Keep eight-way, punctuation, utility and staged geometry unchanged.
  const ordinary=layer==='layer.ja'&&/^kana\.(a|ka|sa|ta|na|ha|ma|ya|ra|wa)$/.test(entry.id);
  const isotropic=referenceLayout&&(ordinary||entry.id==='punctuation'||entry.id==='edit.delete');
  const unit=calibration.thresholdPx/profile.gesturePolicy.initialCellCommitDistance;
  const replayCell=isotropic?{width:unit,height:unit}:logicalCell;
  const a={id:++contacts,pointerId:e.pointerId,entryId:entry.id,layer,b,key,start:p,last:p,lastReplay:0,events:[],cellWidth:replayCell.width,cellHeight:replayCell.height,runtimeMs:0,actions:[],runtimeDispatches:[],unsupported:[]};
  const begin=()=>{try{syncContext();a.snapshot=JSON.parse(live.begin(a.id,a.entryId,a.cellWidth,a.cellHeight));dispatchRuntime(a,a.snapshot,'down',0);}
    catch(err){a.failed=true;record('runtime-error',{contactId:a.id,message:String(err.message||err)});}};
  if(pendingConfirm)pendingConfirm.queue.push(begin);else begin();
  record('down',{contactId:a.id,entryId:entry.id,layer,point:p,otherContacts:[...active.values()].map(x=>x.id),board:box,key,gridAtom,logicalCell,replayCell,hitSource,thresholdPx:isotropic?calibration.thresholdPx:null});
  active.set(e.pointerId,a);b.classList.add('pressed');
  try{b.setPointerCapture(e.pointerId);}catch{}
  a.initialHint=setTimeout(()=>previewContact(a,true),HINT_DELAY_MS);a.holdHint=setTimeout(()=>previewContact(a,true),330);
  a.runtimeTimer=setInterval(()=>advanceContact(a),50);
}
function sample(a,e){
  const p=point(e);record('move',{contactId:a.id,point:p});a.last=p;
  const ms=Math.max(a.lastReplay,Math.round(p.eventMs-a.start.eventMs));
  const event={kind:'move',x:p.x-a.start.x,y:p.y-a.start.y,atMs:ms};
  if(a.events.length<240)a.events.push(event);
  else{a.events[239]=event;a.replayDropped=(a.replayDropped||0)+1;}
  a.lastReplay=ms;
  if(!a.failed)try{if(runtimeStep(a,'move',event.x,event.y,ms))render();}catch(err){a.failed=true;record('runtime-error',{contactId:a.id,message:String(err.message||err)});}
}
function move(e){
  const a=active.get(e.pointerId);if(!a)return;e.preventDefault();
  const coalesced=e.getCoalescedEvents?.()||[];
  for(const p of coalesced.length?coalesced:[e])sample(a,p);
  queueHint(a);
}
function finish(e,cancel,reason=null){
  const a=active.get(e.pointerId);if(!a)return;e.preventDefault();
  const p=reason?{...a.last,eventMs:now()}:point(e),ms=Math.max(a.lastReplay,Math.round(p.eventMs-a.start.eventMs),0);
  record(cancel?'cancel':'up',{contactId:a.id,point:p,reason,otherContacts:[...active.values()].filter(x=>x!==a).map(x=>x.id)});
  active.delete(e.pointerId);clearInterval(a.runtimeTimer);clearTimeout(a.initialHint);clearTimeout(a.holdHint);cancelAnimationFrame(a.hintFrame||0);a.popup?.remove();if(![...active.values()].some(x=>x.b===a.b))a.b.classList.remove('pressed');
  if(!cancel&&(p.x!==a.start.x||p.y!==a.start.y||a.events.length)){
    a.events.push({kind:'move',x:p.x-a.start.x,y:p.y-a.start.y,atMs:ms});
  }
  if(!cancel)a.events.push({kind:'advance',atMs:ms});
  a.events.push({kind:cancel?'cancel':'up',atMs:ms});
  const beforeAtRelease=stateSnapshot();
  const process=()=>processFinish(a,p,ms,cancel,beforeAtRelease);
  if(pendingConfirm){pendingConfirm.queue.push(process);render();return;}
  process();
}
function processFinish(a,p,ms,cancel,beforeAtRelease){
  const before=stateSnapshot();
  try{
    const script=replayScript(a,a.events);
    if(a.failed)throw Error('contact runtime already failed');
    if(!cancel&&(p.x!==a.start.x||p.y!==a.start.y||a.events.length))runtimeStep(a,'move',p.x-a.start.x,p.y-a.start.y,ms);
    if(!cancel)runtimeStep(a,'advance',0,0,ms);
    const endpoint=a.snapshot?.currentEndpointEntryId;
    runtimeStep(a,cancel?'cancel':'up',0,0,ms);
    const last=a.snapshot;
    if(referenceLayout&&!cancel&&last.terminal==='Committed'&&endpoint==='logger.delete.w'){
      const effects=[{actionID:'logger.deleteBoundary',arguments:{}}],prior=stateSnapshot();
      const unsupported=applyActions(effects);a.unsupported.push(...unsupported);
      record('runtime-host-effect',{contactId:a.id,endpoint,actions:effects,before:prior,after:stateSnapshot()});
      a.actions.push(...effects);
    }
    const unsupported=a.unsupported;
    record('result',{contactId:a.id,entryId:a.entryId,layer:a.layer,terminal:last.terminal,candidateEntryId:endpoint,actions:a.actions,runtimeDispatches:a.runtimeDispatches,unsupported,replay:script,replayMode:'legacy-default-semantics',runtimeMode:'stateful-shared-rust',replayDropped:a.replayDropped||0,replayApproximate:!!a.replayDropped,deferred:!!pendingConfirm,beforeAtRelease,before,after:stateSnapshot()});
    if(unsupported.length)$('status').textContent='未対応操作：'+unsupported.join('、');
    else $('status').textContent=productMode?'入力可能 · ブラウザ内入力':'入力可能 · 通常フリック計測';
    flushLayer();
  }catch(err){live.abandon(a.id);record('error',{contactId:a.id,message:String(err.message||err)});$('status').textContent='判定エラー：'+String(err.message||err);flushLayer();}
  render();
}
// Key-to-key visual gaps are part of the touch surface. A down in a gap
// resolves to the nearest rendered key (ties preserve canonical entry order).
// Flick direction remains entirely in Rust.
board.addEventListener('pointerdown',e=>{
  if(!surface||e.button!==0)return;
  const target=e.target.closest?.('[data-entry-id]');
  if(target&&board.contains(target)){
    const r=target.getBoundingClientRect();
    if(e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom){
      const entry=surface.entries.find(x=>x.id===target.dataset.entryId);if(entry)down(e,target,entry,'key');return;
    }
  }
  // A browser may retarget a touch to a nearby button. Use the delivered
  // coordinate for genuine gap geometry instead of trusting the target alone.
  let nearest=null,distance=Infinity;
  for(const b of board.querySelectorAll('[data-entry-id]')){
    const r=b.getBoundingClientRect(),dx=Math.max(r.left-e.clientX,0,e.clientX-r.right),dy=Math.max(r.top-e.clientY,0,e.clientY-r.bottom),d=dx*dx+dy*dy;
    if(d<distance){nearest=b;distance=d;}
  }
  if(nearest){const entry=surface.entries.find(x=>x.id===nearest.dataset.entryId);if(entry)down(e,nearest,entry,'gap');}
});
window.addEventListener('pointermove',move,{passive:false});
window.addEventListener('pointerup',e=>finish(e,false),{passive:false});
window.addEventListener('pointercancel',e=>finish(e,true),{passive:false});
document.addEventListener('pointerdown',e=>{if(e.target.closest('#candidates button')){
  const b=e.target.closest('#candidates button');candidatePointers.set(e.pointerId,{label:b.textContent});record('candidate-down',{point:point(e),label:b.textContent});
}},true);
function releaseCandidatePointer(e){
  const token=candidatePointers.get(e.pointerId);if(!token)return;
  record('candidate-'+(e.type==='pointercancel'?'cancel':'up'),{point:point(e),label:token.label});
  setTimeout(()=>{if(candidatePointers.get(e.pointerId)===token){candidatePointers.delete(e.pointerId);if(!candidatePointers.size&&candidateDirty){candidateDirty=false;renderCandidates();}}},0);
}
document.addEventListener('pointerup',releaseCandidatePointer,true);
document.addEventListener('pointercancel',releaseCandidatePointer,true);
function cancelAll(reason){outputDrag=null;for(const pointerId of [...active.keys()])finish({pointerId,preventDefault(){}},true,reason);for(const [pointerId,token] of candidatePointers)record('candidate-cancel',{pointerId,label:token.label,reason});candidatePointers.clear();if(candidateDirty){candidateDirty=false;renderCandidates();}}
window.addEventListener('blur',()=>cancelAll('window-blur'));
window.addEventListener('pagehide',()=>cancelAll('pagehide'));
document.addEventListener('visibilitychange',()=>{if(document.hidden)cancelAll('hidden');});
$('output').addEventListener('pointerdown',e=>{
  if(e.button!==0||pendingConfirm||!e.target.closest('.text-caret'))return;
  outputDrag=e.pointerId;e.preventDefault();try{$('output').setPointerCapture(e.pointerId);}catch{}
});
$('output').addEventListener('pointermove',e=>{if(outputDrag===e.pointerId){e.preventDefault();outputTap(e,'caret-drag');}});
$('output').addEventListener('pointerup',e=>{outputTap(e,outputDrag===e.pointerId?'caret-drag':'text-tap');outputDrag=null;});
$('output').addEventListener('pointercancel',()=>{outputDrag=null;});
$('cursor-left').addEventListener('click',()=>{moveCaret(-1);render();});
$('cursor-right').addEventListener('click',()=>{moveCaret(1);render();});
$('select-range').addEventListener('click',()=>{
  if(reading)return;
  const before=stateSnapshot();anchor=anchor===null?caret:null;editRevision++;
  record('selection',{before,after:stateSnapshot()});render();
});
$('reconvert').addEventListener('click',reconvertSelection);
function viewportChanged(){applyCalibration();if(core&&layer)record('layout',{layer,geometry:geometry()});}
window.addEventListener('resize',viewportChanged);
window.visualViewport?.addEventListener('resize',viewportChanged);
for(const [id,property] of [['key-height','heightScale'],['key-bottom','bottomScale'],['flick-threshold','thresholdPx']]){
  $(id).addEventListener('change',e=>{
    if(active.size){e.target.value=calibration[property];return;}
    const value=Number(e.target.value);if(!Number.isFinite(value))return;
    calibration[property]=value;applyCalibration();record('calibration',{...calibration,geometry:geometry()});
  });
}
$('export').addEventListener('click',()=>{
  record('export',{activeContacts:[...active.values()].map(x=>x.id),pendingConfirmation:!!pendingConfirm});
  const data={schema:'gesture-ime.flick-log.v1',startedAt:startISO,exportedAt:new Date().toISOString(),clock:'performance.now relative to session start; eventMs uses browser event timestamp',coordinateUnit:'CSS px, viewport',profileId:profile.id,profileVersion:profile.version,layoutVariant:'simeji-reference-v4',hostRevision:'stateful-runtime-v1',calibration:{...calibration},dictionarySource:dictSource,contacts,dropped,records,final:stateSnapshot()};
  const url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='flick-log-'+startISO.replace(/[:.]/g,'-')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
});
$('reset').addEventListener('click',()=>{
  if(active.size||pendingConfirm||!confirm(productMode?'入力を消しますか？':'入力と未保存のログを消して、新しい計測を始めますか？'))return;
  committed='';reading='';caret=0;readingCaret=0;anchor=null;changed();requestedReading=null;candidateReading='';converted=[];conversionGeneration++;clearTimeout(conversionTimer);records=[];contacts=0;dropped=0;seq=0;sessionStart=performance.now();startISO=new Date().toISOString();pendingLayers=[];live.free();live=new core.WebInputRuntime(source);showLayer(initialLayerId,JSON.parse(live.layer('set',initialLayerId)));render();
});
if(productMode){
  document.title='Gesture IME — 実入力';$('page-heading').textContent='Gesture IME';$('export').hidden=true;$('stats').hidden=true;$('reset').textContent='入力を消す';$('copy-text').hidden=false;$('log-description').hidden=true;
  $('back-link').addEventListener('click',e=>{if(parent!==window){e.preventDefault();parent.postMessage({kind:'gesture-ime.input-close'},location.origin);}});
  $('copy-text').addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('output').textContent);$('status').textContent='コピーしました';}catch{ $('status').textContent='コピー出来ません。入力欄を長押しして選択してください。';}});
}
async function boot(){
  try{
    core=await import('./wasm/gesture_ime_core_web.js');await core.default(new URL('./wasm/gesture_ime_core_web_bg.wasm',import.meta.url));
    const handoff=await productProfile;
    referenceLayout=!handoff||handoff.reference===true;
    if(handoff&&!referenceLayout){if(typeof handoff.profileJSON!=='string'||handoff.profileJSON.length>2000000)throw Error('Profile受渡し形式が不正');profile=JSON.parse(handoff.profileJSON);}
    else{const res=await fetch('./default-ja.json');if(!res.ok)throw Error('Profile '+res.status);profile=JSON.parse(await res.text());}
    if(referenceLayout){
    // Only the experiment uses the standard bottom-row positions; the editor/native Profile stays unchanged.
    const root=profile.boards.find(b=>b.id==='board.ja.root');
    const small=root.entries.find(e=>e.id==='kana.transform'), emoji=root.entries.find(e=>e.id==='utility.open');
    if(!small||!emoji)throw Error('かな盤面の小書き・絵文字キーがありません');
    [small.rect,emoji.rect]=[emoji.rect,small.rect];
    // Fixed three mode slots across the reference layouts. Kana/Latin toggle
    // in row 3; numbers and symbols return to kana there.
    const mode=(id,y,text,target)=>({id,rect:{x:0,y,width:2,height:2},resolver:{cases:[],default:{presentation:{text:{base:text,transforms:[]}},onRelease:[{actionID:'layer.set',arguments:{layer:target}}]}}});
    for(const id of ['board.ja.root','board.numbers.root','board.alpha.root','board.symbols.root']){
      const b=profile.boards.find(b=>b.id===id);
      b.entries=b.entries.filter(e=>!e.id.startsWith('mode.'));
      b.entries.push(mode('mode.symbols',0,'記号','layer.symbols'),mode('mode.numbers',2,'123','layer.numbers'),id==='board.ja.root'?mode('mode.alpha',4,'あA','layer.alpha'):mode('mode.hira',4,'あA','layer.ja'));
    }
    // User's directional contract: left comma, right period; distinct
    // second-stage turn down on comma / up on period. No NE dot competing
    // with long shallow right strokes. This is a provisional local layout,
    // not a claim about proprietary Simeji thresholds or exact stage UI.
    const endpoint=(id,x,y,text,actionID='text.insert',args={text:{base:text,transforms:[]}})=>({id,rect:{x,y,width:2,height:2},resolver:{cases:[],default:{presentation:{text:{base:text,transforms:[]}},onRelease:[{actionID,arguments:args}]}}});
    const transition=(id,x,y,text,target)=>({id,rect:{x,y,width:2,height:2},resolver:{cases:[],default:{presentation:{text:{base:text,transforms:[]}},transition:{targetBoardRef:target,lifetime:'transient'}}}});
    const punct=profile.boards.find(b=>b.id==='board.base.punctuation.flick');
    punct.entries=[endpoint('punctuation.tap',-1,-1,'、'),transition('punctuation.w',-3,-1,'、','board.logger.punct.comma'),endpoint('punctuation.n',-1,-3,'？'),transition('punctuation.e',1,-1,'。','board.logger.punct.period'),endpoint('punctuation.s',-1,1,'・')];
    profile.boards.push({id:'board.logger.punct.comma',entries:[endpoint('punctuation.comma.center',-1,-1,'、'),endpoint('punctuation.comma.s',-1,1,'…')]},{id:'board.logger.punct.period',entries:[endpoint('punctuation.period.center',-1,-1,'。'),endpoint('punctuation.period.n',-1,-3,'！')]});
    const deleteBoard={id:'board.logger.delete',entries:[endpoint('logger.delete.center',-1,-1,'⌫','edit.delete',{count:1}),endpoint('logger.delete.w',-3,-1,'一括削除','noop',{})]};
    const originalDelete=root.entries.find(e=>e.id==='edit.delete').resolver.default;
    deleteBoard.entries[0].resolver.default.hold=structuredClone(originalDelete.hold);
    profile.boards.push(deleteBoard);
    for(const b of profile.boards.filter(b=>['board.ja.root','board.numbers.root','board.alpha.root','board.symbols.root'].includes(b.id))){
      const entry=b.entries.find(e=>e.id==='edit.delete');entry.resolver.default=transition(entry.id,0,0,'⌫',deleteBoard.id).resolver.default;
    }
    }
    source=JSON.stringify(profile);
    const result=JSON.parse(core.inspect_profile(source));if(!result.ok)throw Error(result.error);layers=result.profile.layers;
    live=new core.WebInputRuntime(source);
    initialLayerId=!referenceLayout&&layers.some(l=>l.id===handoff?.layerId)?handoff.layerId:result.profile.initialLayerId;
    applyCalibration();showLayer(initialLayerId,JSON.parse(live.layer('set',initialLayerId)));$('status').textContent=productMode?'入力可能 · ブラウザ内入力':'入力可能 · 通常フリック計測';$('reset').disabled=false;render();
    loadConversion();
  }catch(e){$('status').textContent='初期化失敗：'+String(e.message||e);core=null;}
}
boot();
