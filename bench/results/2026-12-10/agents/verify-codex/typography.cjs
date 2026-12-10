const { chromium }=require('/home/skicu/parity-bench-arena/node_modules/playwright');
const { cases }=require('../cases.json');
const { pathToFileURL }=require('node:url');
(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium'});
 try{
  const c=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900}});
  for(const entry of cases.filter(c=>['case-4559','case-098e'].includes(c.case_id))){
   const selectors=entry.case_id==='case-4559'? ['p','td']:['h3','h4','strong'];
   const texts=entry.case_id==='case-4559'?['$84,219,400','USD','$48,120,000','+$2,140,300','$1,450/mo','+1 (212) 555-0194']:['Kockums Hall Overbuild','Public Libraries & Galleries','Veld & Lind Architecture','14 buildings'];
   for(const url of [pathToFileURL(entry.reference_html).href,entry.live_url]){
    const p=await c.newPage();
    await p.goto(url,{waitUntil:'load'});
    await p.evaluate(()=>document.fonts.ready);
    const client=await c.newCDPSession(p);
    await client.send('DOM.enable');
    await client.send('CSS.enable');
    const {root}=await client.send('DOM.getDocument');
    console.log(url);
    for(const text of texts){
     const n=p.locator(selectors.join(', ')).filter({hasText:new RegExp('^\\s*'+text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*$')}).first();
     if(!await n.count())continue;
     const css=await n.evaluate(e=>{
      e.dataset.codexSample='yes';
      const cs=getComputedStyle(e);
      return ['fontFamily','fontSize','fontWeight','fontKerning','fontOpticalSizing','fontSynthesis','fontVariationSettings','fontFeatureSettings','textRendering','letterSpacing','webkitFontSmoothing','color'].map(k=>cs[k]);
     });
     const {nodeId}=await client.send('DOM.querySelector',{nodeId:root.nodeId,selector:'[data-codex-sample="yes"]'});
     const {fonts}=await client.send('CSS.getPlatformFontsForNode',{nodeId});
     await n.evaluate(e=>delete e.dataset.codexSample);
     console.log(text,JSON.stringify(css),JSON.stringify(fonts));
    }
    await p.close();
   }
  }
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exit(1)});
