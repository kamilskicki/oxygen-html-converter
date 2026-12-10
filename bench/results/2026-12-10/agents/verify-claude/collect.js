// usage: node collect.js <url> <outfile> ; collects per-width element data
const { chromium } = require('/home/skicu/parity-bench-arena/node_modules/playwright');
const fs=require('fs');
const WIDTHS=[1440,1100,900,600,390];
const PROPS=['display','visibility','opacity','font-size','font-weight','font-family','font-style','color','background-color','background-image','line-height','letter-spacing','text-align','text-transform','text-decoration-line','padding-top','padding-right','padding-bottom','padding-left','margin-top','margin-bottom','border-top-width','border-top-color','border-left-width','border-bottom-width','border-radius','box-shadow','grid-template-columns','flex-direction','justify-content','align-items','gap','width','max-width','object-fit','order','position'];
(async()=>{
 const [url,out]=process.argv.slice(2);
 const b=await chromium.launch({executablePath:'/usr/bin/chromium'});
 const res={url,widths:{}};
 for(const w of WIDTHS){
  const c=await b.newContext({ignoreHTTPSErrors:true,viewport:{width:w,height:900}});
  const p=await c.newPage();
  await p.goto(url,{waitUntil:'networkidle',timeout:60000});
  await p.waitForTimeout(800);
  res.widths[w]=await p.evaluate((PROPS)=>{
   let root=document.querySelector('main#oxy-main > div') || document.body;
   const rr=root.getBoundingClientRect();
   const norm=s=>(s||'').replace(/\s+/g,' ').trim();
   const els=[root,...root.querySelectorAll('*')].filter(e=>!['SCRIPT','STYLE','LINK','META','NOSCRIPT','BR','path','g','rect','circle','line','polyline','polygon','defs','stop','linearGradient'].includes(e.tagName));
   const list=els.map(e=>{
     const cs=getComputedStyle(e); const r=e.getBoundingClientRect();
     const own=norm([...e.childNodes].filter(n=>n.nodeType==3).map(n=>n.textContent).join(' '));
     const st={}; for(const k of PROPS) st[k]=cs.getPropertyValue(k);
     return {tag:e.tagName.toLowerCase(),id:e.id||'',cls:typeof e.className=='string'?e.className:'',own,full:norm(e.textContent).slice(0,300),
      href:e.getAttribute('href'),src:e.getAttribute('src'),alt:e.getAttribute('alt'),ph:e.getAttribute('placeholder'),
      natW:e.naturalWidth,complete:e.complete,
      pk:(()=>{let a=e.parentElement;while(a&&!norm(a.textContent))a=a.parentElement;return a?norm(a.textContent).slice(0,80):''})(),ci:[...(e.parentElement?e.parentElement.children:[])].filter(x=>x.tagName===e.tagName).indexOf(e),
      rect:[Math.round(r.x-rr.x),Math.round(r.y-rr.y),Math.round(r.width),Math.round(r.height)],st,
      bef:getComputedStyle(e,'::before').content, aft:getComputedStyle(e,'::after').content};
   });
   return {scrollW:document.documentElement.scrollWidth,bodyScrollW:document.body.scrollWidth,rootW:Math.round(rr.width),rootH:Math.round(rr.height),list};
  },PROPS);
  await p.screenshot({path:out.replace('.json',`-${w}.png`),fullPage:true});
  await c.close();
 }
 fs.writeFileSync(out,JSON.stringify(res));
 await b.close();
})();
