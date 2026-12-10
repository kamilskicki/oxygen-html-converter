const fs=require('node:fs/promises');
const { chromium }=require('/home/skicu/parity-bench-arena/node_modules/playwright');
const { pathToFileURL }=require('node:url');
const { cases }=require('../cases.json');
const logos={
 'case-6a04':'Plum Loomworks emblem with three gold lines',
 'case-995a':'Dark green Solstice mark with a gold sun',
 'case-92ed':'Teal Meridian mark with white peaks',
 'case-4559':'Teal Meridian mark with white peaks',
 'case-8ce0':'Dark Kestrel logo with a cyan trace and border',
 'case-8bd8':'Dark green Solstice mark with a gold sun',
 'case-098e':'Dark green Veld and Lind mark with two tan outlines',
 'case-730a':'Plum Loomworks emblem with three gold lines',
};
const architectureTypography=[
 [49,'font-weight','typography_change','Lighter Inter strokes in the reference','Heavier Inter strokes at the same declared weight','all','visual','The practice and project card titles, hero statistics and footer headings appear bolder. The Public Libraries & Galleries title has visibly thicker strokes in corresponding screenshot crops.'],
];
const fintechTypography=[
 [42,'font-weight','typography_change','Lighter bold JetBrains Mono strokes','Heavier bold JetBrains Mono strokes','all','visual','The Consolidated Pool balance and bold prices render with thicker strokes at all five widths, despite the same declared weight.'],
 [208,'font-weight','typography_change','Heavier regular JetBrains Mono strokes','Lighter regular JetBrains Mono strokes','all','visual','The footer phone number renders thinner at all five widths. The same change appears in the currency codes and net-flow amounts wherever the liquidity table is visible.'],
];
const definitions={
 'case-3e51':[
  [4,'img','missing_media','28 × 28 px Veld and Lind mark','No image in the header brand link','all','visual','The graphic next to the Veld & Lind wordmark is missing.'],
  [23,'textContent','text_altered','Submit project brief','Download studio brochure','all','visual','The hero button says it downloads a brochure, but still takes visitors to the studio brief form.'],
  [24,'href','broken_link','#disciplines','https://broken-target.example/missing-practice-404','all','blocker','Explore practice areas no longer jumps to the on-page Practice section. Its new destination is on the reserved .example domain.'],
  [51,'padding-top','spacing_change','26px top and bottom','50px top and bottom',1440,'visual','The Warehouse Overbuilds card gains 24 px of padding above and below its content at 1440 px, increasing the height of the card row.','Warehouse Overbuilds'],
  [100,'border-radius','decoration_removed','12px corners with a drop shadow','0px corners with no shadow','all','visual','The Kockums Hall Overbuild card has square corners and loses its drop shadow.','Kockums Hall Overbuild'],
  [119,'display','breakpoint_hidden','block','none',[600,390],'visual','The Malcolm Reid testimonial disappears at 600 px and 390 px.','Their daylighting model eliminated 40% of our mechanical cooling demand'],
 ],
 'case-c8e3':[
  [4,'img','missing_media','28 × 28 px Kestrel logo','No image in the header brand link','all','visual','The graphic next to the Kestrel Trace wordmark is missing.'],
  [25,'href','broken_link','#features','https://broken-target.example/missing-whitepaper-404','all','blocker','Read storage whitepaper no longer jumps to the on-page Engine section. Its new destination is on the reserved .example domain.'],
  [58,'grid-template-columns','layout_breakpoint','3 columns of about 347px; 2 rows','1 column of 1088px; 6 rows',1440,'visual','At 1440 px the six Engine features stack vertically, adding 728 px to the grid height.','eBPF Zero-Code Probes'],
  [97,'text-align','alignment_change','start (left)','right','all','visual','The customer testimonials heading moves from the left edge of the section to the right edge.'],
  [103,'min-width','mobile_overflow','auto (358px card, 390px page scroll width)','560px minimum (560px card, 576px page scroll width)',390,'visual','The Devon Okafor card makes all three testimonials 560 px wide, extending them 186 px beyond the 390 px viewport and causing horizontal page scrolling.','Querying un-sampled traces by exact tenant ID'],
  [120,'background-color','color_change','rgb(16, 34, 53)','rgb(159, 18, 57)','all','visual','The recommended Scale Fleet plan changes from dark navy to burgundy.','Scale Fleet'],
 ],
 'case-92ed':[
  [12,'background-color','color_change','rgb(15, 118, 110)','rgb(41, 105, 122)',[1440,1100,900],'visual','The header booking button changes from teal to blue-gray at the widths where it is visible.'],
  [60,'font-size','typography_change','30px at 1440/1100/900 and 24px at 600/390, weight 800','19px, weight 400','all','visual','The Core Architecture heading is smaller and lighter at all five widths.'],
  [67,'padding-top','spacing_change','24px top and bottom','46px top and bottom',1440,'visual','The 13-Week Variance Rolling card gains 22 px of padding above and below its content at 1440 px.','13-Week Variance Rolling'],
  [100,'display','breakpoint_hidden','table (visible in a horizontally scrollable container)','none',[600,390],'blocker','The Currency & Entity Matrix disappears at 600 px and 390 px, making its balances and statuses unavailable at those widths.','Entity Primary Bank Currency Available Cash'],
  [147,'border-radius','decoration_removed','16px corners with a drop shadow','0px corners with no shadow','all','visual','The Growth Treasury plan card has square corners and loses its drop shadow.','Growth Treasury'],
  [163,'textContent','text_altered','$3,200/mo','$9,200/mo','all','blocker','Multi-Entity Pro shows $9,200 per month in place of the approved $3,200 per month.','$3,200'],
 ],
 'case-8bd8':[
  [23,'background-color','color_change','rgb(224, 159, 31)','rgb(147, 51, 234)','all','visual','The Start 60-day site trial button changes from gold to purple.'],
  [44,'grid-template-columns','layout_breakpoint','3 columns of about 359px; 2 rows','1 column of 1116px; 6 rows',1440,'visual','At 1440 px the six Forecasting features stack vertically, adding about 400 px to the grid height.','Satellite Cloud Nowcasting'],
  [65,'font-size','typography_change','35.2px / 30.8px / 25.2px / 24.8px / 24.8px at 1440 / 1100 / 900 / 600 / 390, weight 700','20px, weight 400','all','visual','The benchmarks heading is smaller and lighter at all five widths.'],
  [111,'text-align','alignment_change','start (left)','right','all','visual','The subscriptions heading moves from the left edge of the section to the right edge.'],
  [136,'element','element_removed','Utility & IPP plan at $7,800/mo with a Contact IPP Team link','Plan card absent','all','blocker','The entire Utility & IPP plan is missing, including its features, price and contact link.','Utility & IPP'],
  [153,'min-width','mobile_overflow','auto (346px card, 390px page scroll width)','560px minimum (560px card, 582px page scroll width)',390,'visual','The plant-internet FAQ item expands both FAQ cards to 560 px, extending them 192 px beyond the 390 px viewport and causing horizontal page scrolling.','What happens if our plant internet link goes offline?'],
 ],
 'case-730a':[
  [20,'font-size','typography_change','48px font size and line height','28px font size and line height',1440,'visual','At 1440 px the hero title shrinks from three lines to two, reducing the height of the hero by 88 px.'],
  [23,'background-color','color_change','rgb(217, 119, 6)','rgb(37, 99, 235)','all','visual','The Reserve cohort seat button changes from amber to blue.'],
  [29,'grid-template-columns','layout_breakpoint','1 column of 568px at 600px and 358px at 390px','3 columns of about 173px at 600px and 103px at 390px',[600,390],'visual','The curriculum uses three cramped columns at phone widths. At 390 px the first card’s description wraps into 19 lines instead of three, and long words extend outside their cards.','Storage Engines from Scratch'],
  [101,'element','element_removed','Tessa Lindstrom testimonial with attribution','Testimonial absent','all','visual','The third alumni testimonial, about an employer covering tuition, is missing.','My employer covered tuition via our L&D stipend'],
  [116,'textContent','text_altered','$1,950','$5,950','all','blocker','The Live Mentor Cohort price displays $5,950 in place of the approved $1,950.'],
  [130,'margin-top','spacing_change','12px','28px','all','visual','The gap above the FAQ item about itemized receipts is 16 px larger.','Do you provide itemized receipts for company L&D budgets?'],
 ],
};
(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium'});
 let next=1;
 const report={arm:'codex',generated_at:new Date().toISOString(),cases:[]};
 try {
  const page=await browser.newPage({ignoreHTTPSErrors:true});
  for(const entry of cases){
   const key=entry.reference_html.split('/').pop().slice(0,2);
   const measurements=require('./'+key+'.json');
   const logo=logos[entry.case_id];
   const imageFindings=logo?[[4,'img','missing_media',logo,'Gray generic image placeholder','all','visual','A gray image placeholder appears in place of the approved brand graphic beside the header wordmark.']]:[];
   const typography=key==='07'?architectureTypography:key==='01'?fintechTypography:[];
   const findings=[...(definitions[entry.case_id]||[]),...imageFindings,...typography].map(([element,property,kind,source,live,width,severity,description,snippet])=>{
    const ref=measurements.widths[1440].all[element];
    return {id:'f-'+String(next++).padStart(3,'0'),locator:ref.path,text_snippet:snippet??ref.attribs.alt??ref.own,property,kind,source,live,width,severity,description};
   });
   if(findings.length){
    await page.goto(pathToFileURL(entry.reference_html).href,{waitUntil:'domcontentloaded'});
    for(const f of findings) {
     const node=page.locator(f.locator);
     if(await node.count()!==1) throw Error(f.id+' locator '+f.locator);
     const text=await node.evaluate(e=>(e.getAttribute('alt')||e.textContent).trim().replace(/\s+/g,' '));
     if(!f.text_snippet||!text.includes(f.text_snippet)) throw Error(f.id+' snippet: '+f.text_snippet+' in '+text);
    }
   }
   report.cases.push({case_id:entry.case_id,verdict:findings.length?'fail':'pass',findings});
  }
 }finally{await browser.close();}
 await fs.writeFile(__dirname+'/../findings-codex.json',JSON.stringify(report,null,2)+'\n');
 console.log(report.cases.map(c=>[c.case_id,c.verdict,c.findings.length]));
})().catch(err=>{console.error(err);process.exit(1)});
