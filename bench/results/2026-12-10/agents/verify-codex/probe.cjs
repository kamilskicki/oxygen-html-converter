const { chromium } = require('/home/skicu/parity-bench-arena/node_modules/playwright');
const { cases } = require('../cases.json');
const { pathToFileURL } = require('node:url');
(async () => {
 const browser = await chromium.launch({executablePath:'/usr/bin/chromium'});
 const context = await browser.newContext({ignoreHTTPSErrors:true, viewport:{width:1440,height:900}});
 await Promise.all([pathToFileURL(cases[0].reference_html).href, cases[0].live_url, cases[1].live_url, pathToFileURL(cases[1].reference_html).href].map(async url=>{
 const page=await context.newPage();
 const errors=[];
 page.on('requestfailed', r=>errors.push([r.url(),r.failure().errorText]));
 await page.goto(url,{waitUntil:'load',timeout:45000});
 console.log(url,JSON.stringify(await page.evaluate(()=>({
 title:document.title, body:document.body.className,
 fonts:[...document.fonts].map(f=>[f.family,f.status]),
 roots:[...document.body.children].map(e=>[e.tagName,e.id,e.className]).filter(e=>e[0]!=='SCRIPT'),
 h1:[...document.querySelectorAll('h1')].map(e=>({text:e.textContent, f:getComputedStyle(e).fontSize, parents:Array.from((function*(x){while(x){yield x;x=x.parentElement}})(e)).map(e=>[e.tagName,e.id,e.className])})),
 sect:[...document.querySelectorAll('section')].slice(0,12).map(e=>[e.id,e.className]),
 }))),errors);
 }));
 await browser.close();
})().catch(err=>{console.error(err);process.exit(1)});
