const fs=require('fs');
const [refF,liveF]=process.argv.slice(2);
const ref=require('./'+refF), live=require('./'+liveF);
const IGN=new Set(['position']);
const out=[]; const agg=new Map(); const add=(k,w)=>{if(!agg.has(k))agg.set(k,[]);agg.get(k).push(w);};
for(const w of Object.keys(ref.widths)){
 const R=ref.widths[w], L=live.widths[w];
 out.push(`=== ${w}: scrollW ref ${R.scrollW} live ${L.scrollW} | rootH ref ${R.rootH} live ${L.rootH}`);
 const keyOf=e=>e.tag+'|'+(e.full||('@'+e.pk+'#'+e.ci))+'|'+(e.alt||'')+'|'+(e.ph||'');
 const idx=new Map(); L.list.forEach((e,i)=>{const k=keyOf(e); if(!idx.has(k)) idx.set(k,[]); idx.get(k).push(i);});
 const used=new Set(); const pairs=[]; const unmatched=[];
 // match innermost-first so wrappers don't steal: for ref, take same occurrence order; for live choose last unused? use first unused
 const refCount=new Map();
 R.list.forEach((e,i)=>{ if(i===0){pairs.push([e,L.list[0]]);return;} const k=keyOf(e); const c=refCount.get(k)||0; refCount.set(k,c+1);
   const cand=(idx.get(k)||[]).filter(j=>!used.has(j));
   if(cand.length){ // prefer innermost live element (last among those with same key consecutive wrappers)
     const lc=idx.get(k); let j=cand[0];
     // among wrappers with identical key nested, the ref element of same tag; pick first
     used.add(j); pairs.push([e,L.list[j]]);} else unmatched.push(e);});
 for(const [a,b] of pairs){
   const d=[];
   for(const p in a.st){ if(IGN.has(p)) continue; let x=a.st[p], y=b.st[p];
     const nz=v=>v.replace(/rgba\(0, 0, 0, 0\) 0px 0px 0px 0px,? ?/g,'').replace(/,\s*$/,'').trim()||'none';
     if(p==='box-shadow'){x=nz(x);y=nz(y);}
     if(x===y) continue;
     if(p==='border-top-color' && a.st['border-top-width']==='0px' && b.st['border-top-width']==='0px') continue;
     if(a.tag==='svg' && ['display','object-fit','border-top-color'].includes(p)) continue;
     if(p==='font-family'){ if(x.split(',')[0].replace(/"/g,'').trim()===y.split(',')[0].replace(/"/g,'').trim()) continue;}
     if(p==='width'||p==='max-width') continue;
     d.push(`${p}: ${x} -> ${y}`);}
   if(a.href!==b.href) d.push(`href: ${a.href} -> ${b.href}`);
   if(a.tag==='img' && (a.natW>0)!==(b.natW>0)) d.push(`img loaded ${a.natW} -> ${b.natW}`);
   if(a.bef!==b.bef) d.push(`::before ${a.bef} -> ${b.bef}`);
   if(a.aft!==b.aft) d.push(`::after ${a.aft} -> ${b.aft}`);
   const [ax,ay,aw,ah]=a.rect,[bx,by,bw,bh]=b.rect;
   if(Math.abs(aw-bw)>3||Math.abs(ah-bh)>3) d.push(`size ${aw}x${ah} -> ${bw}x${bh}`);
   if(Math.abs(ax-bx)>3) d.push(`x ${ax} -> ${bx}`);
   if(b.rect[2]===0&&b.rect[3]===0&&b.st.display!=='none'&&a.rect[2]>0) continue;
   const lab=`<${a.tag}${a.id?'#'+a.id:''} .${a.cls.slice(0,50)}> "${(a.own||a.full||a.alt||'').slice(0,50)}"`; for(const x of d){ add(lab+' || '+(x.startsWith('size')||x.startsWith('x ')?x.split(' ')[0]:x),w);} 
   if(d.length) out.push(`  <${a.tag}${a.id?'#'+a.id:''} .${a.cls.slice(0,60)}> "${(a.own||a.full).slice(0,50)}" @y${ay}->${by}\n     `+d.join('\n     '));
 }
 for(const e of unmatched) if(e.own||e.tag==='img'||e.tag==='a') out.push(`  UNMATCHED ref <${e.tag}> own="${e.own.slice(0,80)}" full="${e.full.slice(0,80)}" alt=${e.alt} href=${e.href} pk="${e.pk.slice(0,50)}"`);
 const lu=L.list.filter((e,j)=>!used.has(j)&&e.own); for(const e of lu) out.push(`  UNMATCHED live <${e.tag}> own="${e.own.slice(0,80)}"`);
}
if(process.argv[4]==='full') console.log(out.join('\n')); else { let seen=new Set(); for(const l of out) if(l.startsWith('===')||(l.includes('UNMATCHED')&&!seen.has(l))){seen.add(l);console.log(l);} for(const [k,ws] of agg) console.log(ws.join(',').padEnd(22),k);}
