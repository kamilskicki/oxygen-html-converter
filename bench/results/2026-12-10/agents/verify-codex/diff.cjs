const fs=require('node:fs');
const {cases,widths}=require('../cases.json');
const read=k=>JSON.parse(fs.readFileSync(__dirname+'/'+k+'.json'));
const short=s=>s?.length>80?s.slice(0,77)+'...':s;
const meaningful=['backgroundColor','backgroundImage','borderTopWidth','borderTopColor','borderBottomWidth','borderBottomColor','borderLeftWidth','borderLeftColor','borderRightWidth','borderRightColor','borderTopLeftRadius','borderTopRightRadius','borderBottomLeftRadius','borderBottomRightRadius','boxShadow','backdropFilter','filter','clipPath','transform','objectFit','objectPosition','fontSize','fontFamily','fontWeight','fontStyle','letterSpacing','lineHeight','textAlign','textDecorationLine','textTransform','color','display','position','overflowX','overflowY','gridTemplateColumns','gridTemplateRows','gridColumnStart','flexDirection','flexWrap','alignItems','justifyContent','rowGap','columnGap','paddingTop','paddingRight','paddingBottom','paddingLeft','marginTop','marginRight','marginBottom','marginLeft','width','maxWidth','minWidth','height','maxHeight','minHeight','opacity','content'];

function compare(s,l){
 const pairs=[[s[0],l[0]]], missing=[], added=[];
 const pairScore=(a,b)=>{
  const sameTag=a.tag===b.tag;
  if(a.id && a.id===b.id) return 20;
  if(a.id && b.id && a.id!==b.id) return -15;
  if(a.text && a.text===b.text) return sameTag?8:4;
  if(!sameTag && !(a.own&&a.own===b.own)) return -12;
  if(!a.text&&!b.text) return (a.attribs.alt && b.attribs.alt && a.attribs.alt!==b.attribs.alt)?1:4;
  if(!a.text||!b.text) return -4;
  const aa=new Set(a.text.toLowerCase().split(/\W+/).filter(Boolean));
  const bb=new Set(b.text.toLowerCase().split(/\W+/).filter(Boolean));
  const count=[...aa].filter(w=>bb.has(w)).length;
  return 1+6*count/Math.max(aa.size,bb.size,1);
 }
 function descend(a,b) {
  const x=s.filter(el=>el.parent===a.idx), y=l.filter(el=>el.parent===b.idx);
  const dp=Array.from({length:x.length+1},()=>Array(y.length+1).fill(0));
  for(let i=x.length-1;i>=0;i--) for(let j=y.length-1;j>=0;j--)
   dp[i][j]=Math.max(dp[i+1][j],dp[i][j+1],dp[i+1][j+1]+pairScore(x[i],y[j]));
  let i=0,j=0;
  while(i<x.length||j<y.length){
   if(i<x.length&&j<y.length&&dp[i][j]===dp[i+1][j+1]+pairScore(x[i],y[j])) {
    pairs.push([x[i],y[j]]); descend(x[i++],y[j++]);
   } else if(i<x.length&&(j===y.length||dp[i][j]===dp[i+1][j])) missing.push(x[i++]);
   else added.push(y[j++]);
  }
 }
 descend(s[0],l[0]);
 return {pairs,missing,added};
}

function diffs(a,b){
 const changes={};
 if(a.shown!==b.shown) changes.shown=[a.shown,b.shown];
 if(a.own!==b.own) changes.own=[a.own,b.own];
 if(a.attribs.href!==b.attribs.href) changes.href=[a.attribs.href,b.attribs.href];
 if(a.targetExists!==b.targetExists) changes.targetExists=[a.targetExists,b.targetExists];
 for(const prop of ['src','srcset','alt','placeholder','type','action','open','value','required','disabled']){
  if(a.attribs[prop]!==b.attribs[prop]) changes[prop]=[short(a.attribs[prop]),short(b.attribs[prop])];
 }
 if(JSON.stringify(a.natural)!==JSON.stringify(b.natural)) changes.natural=[a.natural,b.natural];
 if(a.svg!==b.svg) changes.svg=[short(a.svg),short(b.svg)];
 if(!a.shown||!b.shown) return changes;
 if(a.textRects.length!==b.textRects.length) changes.textLines=[a.textRects.length,b.textRects.length];
 for(const prop of meaningful) {
  const v=a.styles[prop],w=b.styles[prop];
  if(v===w) continue;
  if(prop.match(/^border.*Color/) && ![a,b].some(e=>parseFloat(e.styles[prop.replace('Color','Width')])>0)) continue;
  if(prop.match(/^font|^lineHeight|^text|^letterSpacing|^color/) && !a.own && !['svg','input','textarea','select','option'].includes(a.tag)) continue;
  if(v?.match(/^-?[\d.]+px$/)&&w?.match(/^-?[\d.]+px$/)&&Math.abs(parseFloat(v)-parseFloat(w))<=0.9) continue;
  if(prop==='display'&& a.rect.every((x,i)=>Math.abs(x-b.rect[i])<0.7)) continue;
  if(prop==='overflowX'||prop==='overflowY'){
   const [c,d]=prop==='overflowX'?[0,1]:[2,3];
   if(![a,b].some(e=>e.scroll[d]-e.scroll[c]>1) && !['auto','scroll'].some(x=>v===x || w===x)) continue;
  }
  changes[prop]=[v,w];
 }
 for(const pseudo of new Set([...Object.keys(a.pseudos),...Object.keys(b.pseudos)])){
  const relevant=['content','backgroundColor','backgroundImage','color','display','width','height','boxShadow','borderBottomWidth','borderTopWidth','borderLeftWidth','borderRightWidth'];
  const g={};
  for(const p of relevant){
   const v=a.pseudos[pseudo]?.[p], w=b.pseudos[pseudo]?.[p];
   if(v!==w)g[p]=[v,w];
  }
  if(Object.keys(g).length)changes[pseudo]=g;
 }
 return changes;
}

for(const c of cases) {
 const source=read(c.reference_html.split('/').pop().slice(0,2)),live=read(c.case_id);
 const output={errors:[source.errors,live.errors],widths:{}};
 for(const w of widths) {
  const s=source.widths[w],l=live.widths[w];
  const {pairs,missing,added}=compare(s.all,l.all);
  const changed=pairs.map(([a,b])=>({id:a.idx,lid:b.idx,path:a.path,tag:a.tag,text:short(a.text),a:a.rect,b:b.rect, changes:diffs(a,b)}))
  .filter(e=>Object.keys(e.changes).length);
  output.widths[w]={scroll:[s.documentScroll,l.documentScroll],missing:missing.map(e=>[e.idx,e.tag,e.cls,short(e.text),e.shown,e.rect]), added:added.map(e=>[e.idx,e.tag,e.cls,short(e.text),e.shown,e.rect]),changed};
 }
 fs.writeFileSync(__dirname+'/'+c.case_id+'-diff.json',JSON.stringify(output,null,2));
 console.log(c.case_id,Object.fromEntries(widths.map(w=>[w,[output.widths[w].changed.length,output.widths[w].missing.length,output.widths[w].added.length,output.widths[w].scroll.map(e=>e.slice(1))]])),output.errors);
}
