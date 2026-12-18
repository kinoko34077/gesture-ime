// Bounded local dictionary suggestions. Mozc remains the only phrase converter.
// No learning, automatic correction, network query or guessed next-word model.
const GROUPS=['あいうえおぁぃぅぇぉ','かきくけこがぎぐげご','さしすせそざじずぜぞ','たちつてとだぢづでどっ','なにぬねの','はひふへほばびぶべぼぱぴぷぺぽ','まみむめも','やゆよゃゅょ','らりるれろ','わをんゎ'];
const substitutions=new Map(GROUPS.flatMap(g=>[...g].map(c=>[c,[...g].filter(x=>x!==c)])));
const KANA=/^[ぁ-ゖー]{2,24}$/u;
export class PredictionIndex{
  constructor(data){
    if(data?.schema!=='gesture-ime.mozc-lexicon.v1'||!Array.isArray(data.entries)||data.entries.length>80000)throw Error('invalid prediction lexicon');
    this.rows=data.entries;this.revision=data.revision;
  }
  lowerBound(s){let lo=0,hi=this.rows.length;while(lo<hi){const m=(lo+hi)>>1;if(this.rows[m][0]<s)lo=m+1;else hi=m;}return lo;}
  exact(s){const out=[];for(let i=this.lowerBound(s);i<this.rows.length&&this.rows[i][0]===s;i++)out.push(this.rows[i]);return out;}
  complete(prefix,limit=4){
    if(!KANA.test(prefix))return [];
    const rows=[];for(let i=this.lowerBound(prefix);i<this.rows.length&&this.rows[i][0].startsWith(prefix);i++){
      const row=this.rows[i];if(row[0].length>prefix.length)rows.push(row);
    }
    return rows.sort((a,b)=>(a[2]+120*(a[0].length-prefix.length))-(b[2]+120*(b[0].length-prefix.length))).slice(0,limit);
  }
  correct(reading,limit=3){
    if(!KANA.test(reading)||reading.length>8)return [];
    const rows=[],exact=this.exact(reading),bestCost=exact.length?Math.min(...exact.map(r=>r[2])):Infinity;
    for(let i=0;i<reading.length;i++)for(const replacement of substitutions.get(reading[i])||[]){
      const alt=reading.slice(0,i)+replacement+reading.slice(i+1);
      for(const row of this.exact(alt))if(row[2]+700<bestCost)rows.push(row);
    }
    return rows.sort((a,b)=>a[2]-b[2]).slice(0,limit);
  }
  suggest(reading,segments){
    if(!reading)return [];
    const out=[],seen=new Set(),add=(row,prefix,head,source)=>{
      const text=head+row[1],key=JSON.stringify([text,reading.length]);if(seen.has(key))return;seen.add(key);
      out.push({text,consume:reading.length,source,completionReading:prefix+row[0]});
    };
    // Whole-reading prefix, and actual last Mozc segment with preceding
    // best path retained. No guesses about unexposed Mozc connection costs.
    for(const row of this.complete(reading))add(row,'','','prediction');
    if(segments?.length>1){
      const last=segments.at(-1),previous=segments.slice(0,-1);
      const prefix=previous.map(s=>s.key).join(''),head=previous.map(s=>s.candidates[0]).join('');
      for(const row of this.complete(last.key,3))add(row,prefix,head,'prediction');
    }
    for(const row of this.correct(reading))add(row,'','','correction');
    return out.slice(0,10);
  }
}
