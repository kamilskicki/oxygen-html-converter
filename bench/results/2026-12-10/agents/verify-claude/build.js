const fs=require('fs');
let n=0; const f=(o)=>({id:'f-'+String(++n).padStart(3,'0'),...o});
const cases=[
{case_id:'case-3e51',verdict:'fail',findings:[
 f({locator:'.vl-header img[alt="Veld and Lind mark"]',text_snippet:'Veld and Lind mark',property:'img',kind:'missing_media',source:'28x28 logo image',live:'no <img> rendered',width:'all',severity:'visual',description:'Header logo mark image is missing on the live page.'}),
 f({locator:'.vl-hero a.vl-btn--primary',text_snippet:'Submit project brief',property:'textContent',kind:'text_altered',source:'Submit project brief',live:'Download studio brochure',width:'all',severity:'visual',description:'Primary hero CTA label changed.'}),
 f({locator:'.vl-hero a.vl-btn--ghost',text_snippet:'Explore practice areas',property:'href',kind:'broken_link',source:'#disciplines',live:'https://broken-target.example/missing-practice-404',width:'all',severity:'blocker',description:'Secondary hero CTA points to a broken external URL instead of the #disciplines anchor.'}),
 f({locator:'#voices .vl-quote:nth-of-type(2)',text_snippet:'Their daylighting model eliminated 40% of our mechanical cooling demand',property:'display',kind:'breakpoint_hidden',source:'block',live:'none',width:[390,600],severity:'visual',description:'Second testimonial is hidden on mobile/small tablet widths.'}),
 f({locator:'#disciplines article.vl-card:nth-of-type(2)',text_snippet:'Warehouse Overbuilds',property:'padding-top',kind:'spacing_change',source:'26px (top/bottom)',live:'50px (top/bottom)',width:1440,severity:'visual',description:'Adaptive Reuse card vertical padding nearly doubled at desktop, making it taller than its siblings.'}),
]},
{case_id:'case-c8e3',verdict:'fail',findings:[
 f({locator:'header img[alt="Kestrel logo"]',text_snippet:'Kestrel logo',property:'img',kind:'missing_media',source:'28x28 logo image',live:'no <img> rendered',width:'all',severity:'visual',description:'Header logo image is missing.'}),
 f({locator:'section:first-of-type a[href="#features"]',text_snippet:'Read storage whitepaper',property:'href',kind:'broken_link',source:'#features',live:'https://broken-target.example/missing-whitepaper-404',width:'all',severity:'blocker',description:'Hero secondary CTA links to a broken external URL.'}),
 f({locator:'#proof h2',text_snippet:'Trusted by infrastructure teams running 24/7 systems',property:'text-align',kind:'alignment_change',source:'start',live:'right',width:'all',severity:'visual',description:'Proof section heading is right-aligned instead of left.'}),
 f({locator:'#proof .md\\:grid-cols-3',text_snippet:'We cut our observability bill by 61%',property:'overflow-x',kind:'mobile_overflow',source:'grid 358px wide, page scrollWidth 390',live:'grid 560px wide, page scrollWidth 576',width:390,severity:'blocker',description:'Testimonial grid gets a fixed 560px track at 390px, causing horizontal page overflow.'}),
 f({locator:'#features .lg\\:grid-cols-3',text_snippet:'eBPF Zero-Code Probes',property:'grid-template-columns',kind:'layout_breakpoint',source:'3 columns (~347px each)',live:'1 column (1088px)',width:1440,severity:'visual',description:'Feature cards collapse to a single column at 1440 instead of 3 columns (page ~730px taller).'}),
 f({locator:'#plans .border-cyanwire',text_snippet:'Scale Fleet',property:'background-color',kind:'color_change',source:'rgb(16, 34, 53)',live:'rgb(159, 18, 57)',width:'all',severity:'visual',description:'Recommended Scale Fleet plan card background changed from dark navy to crimson.'}),
]},
{case_id:'case-6a04',verdict:'pass',findings:[]},
{case_id:'case-995a',verdict:'pass',findings:[]},
{case_id:'case-92ed',verdict:'fail',findings:[
 f({locator:'header a[href="#pricing"].bg-tealbrand',text_snippet:'Book a treasury walk-through',property:'background-color',kind:'color_change',source:'rgb(15, 118, 110)',live:'rgb(41, 105, 122)',width:[600,900,1100,1440],severity:'visual',description:'Header CTA button colour differs from brand teal (button hidden by design at 390).'}),
 f({locator:'#capabilities h2',text_snippet:'Built for finance teams that outgrew fragile CSV macros.',property:'font-size',kind:'typography_change',source:'30px/800 (24px at <640)',live:'19px/400',width:'all',severity:'visual',description:'Core Architecture H2 shrank and lost its extra-bold weight.'}),
 f({locator:'#capabilities article:nth-of-type(2)',text_snippet:'13-Week Variance Rolling',property:'padding-top',kind:'spacing_change',source:'24px (top/bottom)',live:'46px (top/bottom)',width:1440,severity:'visual',description:'Second capability card has inflated vertical padding at desktop.'}),
 f({locator:'#liquidity table',text_snippet:'Meridian North America Inc.',property:'display',kind:'breakpoint_hidden',source:'table',live:'none',width:[390,600],severity:'blocker',description:'Subsidiary liquidity table is hidden on mobile; the section shows an empty bordered box.'}),
 f({locator:'#pricing .rounded-2xl:first-child',text_snippet:'Growth Treasury',property:'border-radius',kind:'decoration_removed',source:'16px + shadow-sm',live:'0px, no shadow',width:'all',severity:'visual',description:'Growth Treasury pricing card lost its rounded corners and shadow.'}),
 f({locator:'#pricing p.font-mono.text-3xl.text-white',text_snippet:'$3,200/mo',property:'textContent',kind:'text_altered',source:'$3,200/mo',live:'$9,200/mo',width:'all',severity:'blocker',description:'Multi-Entity Pro price changed.'}),
]},
{case_id:'case-4559',verdict:'pass',findings:[]},
{case_id:'case-8ce0',verdict:'pass',findings:[]},
{case_id:'case-8bd8',verdict:'fail',findings:[
 f({locator:'.sg-hero a.sg-btn--gold',text_snippet:'Start 60-day site trial',property:'background-color',kind:'color_change',source:'rgb(224, 159, 31)',live:'rgb(147, 51, 234)',width:'all',severity:'visual',description:'Primary hero CTA changed from gold to purple.'}),
 f({locator:'#platform .sg-features',text_snippet:'Satellite Cloud Nowcasting',property:'grid-template-columns',kind:'layout_breakpoint',source:'3 columns (~359px each)',live:'1 column (1116px)',width:1440,severity:'visual',description:'Platform features grid collapses to one column at desktop.'}),
 f({locator:'#sites h2.sg-h2',text_snippet:'Verified commercial microgrid benchmarks',property:'font-size',kind:'typography_change',source:'35.2px/700 at 1440 (fluid 24.8–35.2px)',live:'20px/400',width:'all',severity:'visual',description:'Sites section heading shrank to a fixed 20px and lost bold weight.'}),
 f({locator:'#pricing h2.sg-h2',text_snippet:'Site-based dispatch licensing',property:'text-align',kind:'alignment_change',source:'start',live:'right',width:'all',severity:'visual',description:'Pricing heading is right-aligned.'}),
 f({locator:'#pricing .sg-plan:nth-of-type(3)',text_snippet:'Utility & IPP',property:'element',kind:'element_removed',source:'third plan card ($7,800/mo, Contact IPP Team)',live:'absent',width:'all',severity:'blocker',description:'Utility & IPP pricing plan card is missing entirely.'}),
 f({locator:'#faq .sg-faq',text_snippet:'Which inverter and BESS controllers are supported',property:'overflow-x',kind:'mobile_overflow',source:'grid 346px, page scrollWidth 390',live:'grid 560px, page scrollWidth 582',width:390,severity:'blocker',description:'FAQ grid forced to 560px at 390px causing horizontal page scroll.'}),
]},
{case_id:'case-098e',verdict:'pass',findings:[]},
{case_id:'case-730a',verdict:'fail',findings:[
 f({locator:'section:first-of-type h1',text_snippet:'Ship real distributed systems with staff engineers',property:'font-size',kind:'typography_change',source:'48px / line-height 48px',live:'28px / line-height 28px',width:1440,severity:'visual',description:'Hero H1 drops to mobile size at desktop width.'}),
 f({locator:'section:first-of-type a[href="#tuition"].bg-marigold',text_snippet:'Reserve cohort seat',property:'background-color',kind:'color_change',source:'rgb(217, 119, 6)',live:'rgb(37, 99, 235)',width:'all',severity:'visual',description:'Primary hero CTA changed from marigold to blue.'}),
 f({locator:'#tracks .lg\\:grid-cols-3',text_snippet:'Storage Engines from Scratch',property:'grid-template-columns',kind:'layout_breakpoint',source:'1 column',live:'3 columns (~103px each at 390, ~173px at 600)',width:[390,600],severity:'blocker',description:'Track cards are squeezed into 3 narrow columns on mobile instead of stacking.'}),
 f({locator:'#alumni blockquote:nth-of-type(3)',text_snippet:'My employer covered tuition via our L&D stipend',property:'element',kind:'element_removed',source:'third testimonial (Tessa Lindstrom)',live:'absent',width:'all',severity:'visual',description:'Third alumni testimonial is missing.'}),
 f({locator:'#tuition p.text-3xl.text-white',text_snippet:'$1,950',property:'textContent',kind:'text_altered',source:'$1,950',live:'$5,950',width:'all',severity:'blocker',description:'Live Mentor Cohort price changed.'}),
 f({locator:'#faq details:nth-of-type(2)',text_snippet:'Do you provide itemized receipts for company L&D budgets',property:'margin-top',kind:'spacing_change',source:'12px',live:'28px',width:'all',severity:'visual',description:'Gap above the second FAQ item enlarged.'}),
]},
];
fs.writeFileSync('findings-claude.json',JSON.stringify({arm:'claude',generated_at:new Date().toISOString(),cases},null,1));
