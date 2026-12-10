const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const id=process.argv[2];
const mode=process.argv[3]||'new';
const dir='work-xa';
const oxy=(name,data)=>{
 const file=dir+'/'+id+'-'+name+'.input.json';
 fs.writeFileSync(file,JSON.stringify(data));
 const output=execFileSync(process.execPath,['tools/oxy.cjs','run','oxygen/'+name,'--input-file',file],{
   env:{...process.env,OXY_CALL_LOG:process.cwd()+'/'+dir+'/calls.jsonl'},
   encoding:'utf8',maxBuffer:24*1024*1024
 });
 const result=JSON.parse(output);
 fs.writeFileSync(dir+'/'+id+'-'+name+'.json',output);
 return result;
};
let post;
if(mode==='new'){
 post=oxy('create-post',{title:'zz-converter-test-bench-agent-xa-'+id,status:'draft',post_type:'page'});
} else {
 post=JSON.parse(fs.readFileSync(dir+'/'+id+'-create-post.json','utf8'));
}
const post_id=post.post_id;
const html=fs.readFileSync(dir+'/fragment-'+id+'.html','utf8');
if (mode==='css') {
  const update=oxy('insert-stylesheet',{stylesheet:html.match(/<style>([\s\S]*?)<\/style>/)[1],collection:'Benchmark xa '+id});
  console.log(id,update.created_selectors,update.warnings?.length,update.warnings?.slice(0,6));
} else {
  const previous=mode==='replace'?JSON.parse(fs.readFileSync(dir+'/'+id+'-html-to-page.json','utf8')).inserted_element_ids:[];
  const imported=oxy('html-to-page',{post_id,html,collection:'Benchmark xa '+id});
  console.log(id,post_id,imported.inserted_element_ids,imported.created_selectors,imported.warnings?.length,imported.warnings?.slice(0,10));
  if(!imported.success || !imported.inserted_element_ids?.length) throw new Error('Empty conversion');
  if(previous.length){
    const removed=oxy('edit-post',{post_id,operations:previous.map(element_id=>({op:'delete',payload:{element_id}}))});
    if(!removed.success) throw new Error('Previous page layout removal failed');
  }
  const publish=oxy('change-post-status',{post_id,status:'publish'});
  if(!publish.success) throw new Error('Publication failed');
  console.log(id,publish.url);
}
