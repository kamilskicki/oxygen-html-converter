const { chromium }=require('/home/skicu/parity-bench-arena/node_modules/playwright');
const { cases,widths }=require('../cases.json');
const { pathToFileURL }=require('node:url');
(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium'});
 try{
  const c=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900}});
  const sources=[...new Set(cases.map(e=>e.reference_html))].map(x=>[x.split('/').pop().slice(0,2),pathToFileURL(x).href,false]);
  const jobs=[...sources,...cases.map(e=>[e.case_id,e.live_url,true])];
  await Promise.all(Array.from({length:3},async()=>{
   while(jobs.length){
    const [key,url,live]=jobs.shift();
    const p=await c.newPage();
    await p.goto(url,{waitUntil:'load'});
    const root=p.locator(live?'#oxy-main > .oxy-container':'body');
    for(const w of [1440,390]){
     await p.setViewportSize({width:w,height:900});
     const headers=await root.locator('details > summary').all();
     for(const h of headers){
      const initial=await h.evaluate(e=>e.parentElement.open);
      await h.press('Enter');
      if(await h.evaluate(e=>e.parentElement.open)===initial)throw Error(key+' '+w+' FAQ failed toggle');
      await h.press('Enter');
      if(await h.evaluate(e=>e.parentElement.open)!==initial)throw Error(key+' '+w+' FAQ failed restore');
     }
    }
    const overflow=await p.evaluate(()=>{
     window.scrollTo({left:999,top:window.scrollY,behavior:"instant"});
     return {viewport:innerWidth, scrollX, scrollWidth:document.documentElement.scrollWidth, overflow:[getComputedStyle(document.documentElement).overflowX,getComputedStyle(document.body).overflowX]};
    });
    const data=await root.evaluate(r=>{
     const hyperlinks=[...r.querySelectorAll('a[href]')].map(e=>{
      const href=e.getAttribute('href');
      return {text:e.textContent.trim().replace(/\s+/g,' '),href,resolves:href.startsWith('#')?!!document.getElementById(href.slice(1)):null};
     });
     const domestic=hyperlinks.filter(e=>e.resolves===false);
     const external=hyperlinks.filter(e=>e.resolves===null);
     const icons=[...r.querySelectorAll('header .oxy-svg-icon2 svg, header button svg')].map(e=>[e.getBoundingClientRect().width,e.getBoundingClientRect().height]);
     const imgs=[...r.querySelectorAll('img')].map(e=>({alt:e.alt,loaded:e.complete&&e.naturalWidth>0}));
     return {domestic,external,icons,imgs};
    });
    console.log(key,JSON.stringify({overflow,...data}));
    await p.close();
   }
  }));
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exit(1)});
