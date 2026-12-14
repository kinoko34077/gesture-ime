// Thin browser adapter for hechima's documented worker protocol (Mozc).
// No duplicate language model or dictionary. Learning disabled for reproducible measurement.
export const MOZC_SOURCE='hechima-worker 0.25.0 / Mozc wasm 0.7.1 @ 8744976586a90e89e3c19f708d2c056f8c526b78';
export class MozcConverter {
  constructor(onProgress=()=>{}) {
    this.onProgress=onProgress;this.ready=false;this.pending=new Map();this.nextId=0;
    this.worker=new Worker(new URL('./vendor/mozc/hechima-worker.js',import.meta.url));
    this.worker.addEventListener('message',e=>this.receive(e.data));
    this.worker.addEventListener('error',e=>this.fail(new Error(e.message||'Worker error')));
    this.worker.addEventListener('messageerror',()=>this.fail(new Error('Worker message error')));
  }
  init(){
    if(this.initialization)return this.initialization;
    this.initialization=new Promise((resolve,reject)=>{
      this.initResolve=resolve;this.initReject=reject;
      this.initTimer=setTimeout(()=>this.fail(new Error('辞書読込みタイムアウト')),120000);
      this.worker.postMessage({type:'init',wasmJs:'./hechima-wasm.js',dataUrl:'./mozc.data',learning:false});
    });
    return this.initialization;
  }
  fail(e){
    this.ready=false;clearTimeout(this.initTimer);
    this.initReject?.(e);
    for(const request of this.pending.values()){clearTimeout(request.timer);request.reject(e);}
    this.pending.clear();this.worker.terminate();
  }
  receive(m){
    if(!m||typeof m!=='object')return;
    if(m.type==='progress'){this.onProgress(m);return;}
    if(m.type==='error'){this.fail(new Error(m.message));return;}
    if(m.type==='ready'){
      if(m.protocol!==0||m.version!=='0.25.0'||m.features?.learn||m.features?.persist){this.fail(new Error('変換エンジンの版または学習設定が不一致'));return;}
      clearTimeout(this.initTimer);this.ready=true;this.initResolve(m);return;
    }
    if(m.type==='result'){
      const p=this.pending.get(m.id);if(!p)return;
      this.pending.delete(m.id);clearTimeout(p.timer);
      if(m.error){p.reject(new Error(m.error));return;}
      if(p.type==='reconvert'){
        const reading=Array.isArray(m.segments)?m.segments.map(s=>s.key).join(''):'';
        p.resolve({reading,candidates:toCandidates(reading,m.segments)});
      }else if(p.type==='convert-detailed')p.resolve({candidates:toCandidates(p.reading,m.segments),segments:m.segments});
      else p.resolve(toCandidates(p.reading,m.segments));
    }
  }
  convert(reading){return this.request('convert',reading);}
  convertDetailed(reading){return this.request('convert-detailed',reading);}
  reconvert(text){return this.request('reconvert',text);}
  request(type,reading){
    if(!this.ready)return Promise.reject(new Error('Mozc未初期化'));
    if(!reading||reading.length>256)return Promise.resolve(type==='reconvert'?null:type==='convert-detailed'?{candidates:[],segments:[]}:[]);
    const id=++this.nextId;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(id);reject(new Error('変換タイムアウト'));},10000);
      this.pending.set(id,{resolve,reject,timer,reading,type});
      this.worker.postMessage(type==='reconvert'?{type,id,surface:reading,maxCands:24}:{type:'convert',id,kana:reading,maxCands:24});
    });
  }
}
export function toCandidates(reading,segments){
  if(!Array.isArray(segments)||!segments.length||segments.some(s=>typeof s.key!=='string'||!s.key||!Array.isArray(s.candidates)||!s.candidates.length||s.candidates.some(c=>typeof c!=='string'||!c)))return [];
  if(segments.map(s=>s.key).join('')!==reading)return [];
  const out=[],seen=new Set(),add=(text,consume)=>{
    const key=JSON.stringify([text,consume]);if(seen.has(key))return;seen.add(key);out.push({text,consume,source:'mozc'});
  };
  // Whole-phrase best path, then first-segment choices (partial commit), then
  // alternate whole paths varying the first segment. Never invent reading lengths.
  const best=segments.map(s=>s.candidates[0]);
  add(best.join(''),reading.length);
  for(const text of segments[0].candidates)add(text,segments[0].key.length);
  if(segments.length>1)for(let i=0;i<segments.length&&out.length<48;i++)for(const text of segments[i].candidates.slice(1,6)){
    if(out.length>=48)break;const path=best.slice();path[i]=text;add(path.join(''),reading.length);
  }
  return out;
}
