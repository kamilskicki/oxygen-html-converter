const {cases,widths}=require('../cases.json');
for(const c of cases.filter(c=>!process.argv[2]||process.argv[2].split(',').some(k=>c.case_id.endsWith(k)))){
 const d=require('./'+c.case_id+'-diff.json');
 const ref=require('./'+c.reference_html.split('/').pop().slice(0,2)+'.json');
 console.log(c.case_id,JSON.stringify(widths.map(w=>[w,d.widths[w].scroll])));
 const basic=process.argv[3]!=='full';
 const groups={};
 for(const w of widths)for(const e of d.widths[w].changed)for(const [p,vals] of Object.entries(e.changes)){
  if(basic&&['width','height','gridTemplateRows','textLines','gridTemplateColumns','svg'].includes(p))continue;
  const desc=JSON.stringify([e.id,p,vals]);
  (groups[desc]??=[]).push(w);
 }
 for(const [key,ws] of Object.entries(groups).sort(([a],[b])=>JSON.parse(a)[0]-JSON.parse(b)[0])){
  const [id,p,vals]=JSON.parse(key);
  const el=ref.widths[1440].all[id];
  console.log(id,el.tag,el.id||el.cls||'',(el.own||el.text).slice(0,52),p,JSON.stringify(vals), ws.length===5?'all':ws.join(','));
 }
 console.log('missing',d.widths[1440].missing);
 console.log('added',d.widths[1440].added);
}
