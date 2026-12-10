const { chromium } = require('/home/skicu/parity-bench-arena/node_modules/playwright');
const { cases, widths } = require('../cases.json');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs/promises');
const dest=__dirname;

const properties = `display position top right bottom left boxSizing overflowX overflowY visibility opacity color backgroundColor backgroundImage backgroundSize backgroundPosition backgroundRepeat borderTopColor borderTopStyle borderTopWidth borderRightColor borderRightStyle borderRightWidth borderBottomColor borderBottomStyle borderBottomWidth borderLeftColor borderLeftStyle borderLeftWidth borderTopLeftRadius borderTopRightRadius borderBottomLeftRadius borderBottomRightRadius boxShadow outlineWidth outlineStyle outlineColor backdropFilter filter width height maxWidth minWidth maxHeight minHeight paddingTop paddingRight paddingBottom paddingLeft marginTop marginRight marginBottom marginLeft rowGap columnGap gridTemplateColumns gridTemplateRows gridColumnStart gridColumnEnd gridRowStart gridRowEnd gridAutoFlow flexDirection flexWrap flexGrow flexShrink flexBasis alignItems alignSelf justifyItems justifyContent justifySelf placeContent order textAlign textDecorationLine textDecorationColor textTransform whiteSpace fontSize fontWeight fontFamily fontStyle lineHeight letterSpacing objectFit objectPosition verticalAlign transform clipPath content listStyleType listStylePosition zIndex aspectRatio`.split(' ');

async function collect(page, url, key, live) {
 const errors=[];
 page.on('requestfailed', r=>errors.push([r.url(),r.failure().errorText]));
 page.on('response', r=>{if(r.status()>=400) errors.push([r.url(),r.status()]);});
 const response=await page.goto(url,{waitUntil:'load',timeout:45000});
 const out={url,status:response?.status(),errors,widths:{}};
 for(const width of widths) {
  await page.setViewportSize({width,height:900});
  await page.evaluate(async()=>{ await document.fonts.ready; await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))); });
  out.widths[width]=await page.evaluate(({live,properties})=>{
   const normalize=s=>s?.trim().replace(/\s+/g,' ');
   const root=live? document.querySelector('#oxy-main > .oxy-container'):document.body;
   if (!root) return {error:'Root not found'};
   const all=[];
   function path(el) {
    if(el.id) return '#'+CSS.escape(el.id);
    if(el===root) return 'body';
    const name=CSS.escape(el.localName);
    const siblings=[...el.parentElement.children].filter(x=>x.localName===el.localName);
    return path(el.parentElement)+' > '+name+(siblings.length>1?':nth-of-type('+(siblings.indexOf(el)+1)+')':'');
   }
   function walk(el,parent,hidden) {
    if(['script','style','link','noscript','br'].includes(el.localName)) return;
    if(el instanceof SVGElement && el.localName!=='svg') return;
    const cs=getComputedStyle(el);
    const rect=el.getBoundingClientRect();
    const text=normalize(el.textContent);
    const own=normalize([...el.childNodes].filter(n=>n.nodeType===3).map(n=>n.nodeValue).join(''));
    const attribs={};
    for(const a of ['href','src','srcset','alt','title','action','method','aria-label','role','type','target','name','placeholder','required','open','disabled','value','viewBox','loading']) {
     if(el.hasAttribute(a)) attribs[a]=el.getAttribute(a);
    }
    const styles=Object.fromEntries(properties.map(p=>[p,cs[p]]));
    const pseudos={};
    for(const pseudo of ['::before','::after','::marker']) {
     const pc=getComputedStyle(el,pseudo);
     if(pc.content!=='none' && (pc.content!=='normal'||(pseudo==='::marker'&&cs.display==='list-item'))) pseudos[pseudo]=Object.fromEntries(properties.map(p=>[p,pc[p]]));
    }
    const idx=all.length;
    const shown=!hidden && cs.display!=='none' && cs.visibility!=='hidden' && cs.opacity!=='0';
    const textRects=[];
    for (const n of el.childNodes) {
     if (n.nodeType!==3||!normalize(n.nodeValue)) continue;
     const r=document.createRange(); r.selectNodeContents(n);
     for(const a of r.getClientRects()) if(a.width&&a.height) textRects.push([a.x,a.y,a.width,a.height]);
    }
    all.push({idx,parent,path:path(el),tag:el.localName,id:el.id,cls:el.getAttribute('class'),text,own,attribs,styles,pseudos,shown,rect:[rect.x,rect.y,rect.width,rect.height],textRects,scroll:[el.clientWidth,el.scrollWidth,el.clientHeight,el.scrollHeight], ...(el.localName==='img'?{natural:[el.naturalWidth,el.naturalHeight],currentSrc:el.currentSrc}:{}),...(el.localName==='svg'?{svg:el.innerHTML.trim().replace(/\s+/g,' ')}:{}), ...(attribs.href?.startsWith('#')?{targetExists:attribs.href.length>1&&!!document.getElementById(attribs.href.slice(1))}:{})});
    for(const ch of el.children) walk(ch,idx, !shown && cs.visibility!=='hidden');
   }
   walk(root,null,false);
   return {all, documentScroll:[document.documentElement.clientWidth,document.documentElement.scrollWidth,document.documentElement.scrollHeight],title:document.title};
  }, {live,properties});
 }
 await fs.writeFile(dest+'/'+key+'.json',JSON.stringify(out));
 console.log(key, out.status, widths.map(w=>out.widths[w].all?.length), errors.length);
 await page.close();
}

(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium'});
 try {
  const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900}});
  const sources=[...new Set(cases.map(c=>c.reference_html))].map(p=>[pathToFileURL(p).href,p.split('/').pop().slice(0,2),false]);
  const jobs=[...sources,...cases.map(c=>[c.live_url,c.case_id,true])];
  await Promise.all(Array.from({length:4},async()=>{
   while(jobs.length){
    const j=jobs.shift();
    try {await collect(await context.newPage(),...j);} catch(e){console.error(j[1],e);}
   }
  }));
 } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exit(1)});
