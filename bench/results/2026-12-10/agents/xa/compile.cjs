const {chromium}=require('/mnt/LAB/WordPress/Html to Oxygen/bench-arena/node_modules/playwright');
const fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const id=process.argv[2];
const prefix='xa-'+id+'-';
const filename=fs.readdirSync('reference').find(name=>name.startsWith(id+'-'));
const dir='work-xa';
const widths=[1440,1100,900,600,390];
const breakpoints=require('./breakpoints.json').breakpoints;
(async()=>{
  const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
  try {
    const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:1440,height:900}});
    await page.goto(pathToFileURL(path.resolve('reference',filename)).href,{waitUntil:'load',timeout:35000});
    await page.waitForFunction(()=>[...document.styleSheets].some(sheet=>{try{return sheet.cssRules.length>60}catch{return false}}));
    const states=[];
    for (const width of widths) {
      await page.setViewportSize({width,height:900});
      await page.evaluate(()=>document.fonts.ready);
      states.push(await page.evaluate(()=>{
        const elements=[document.body,...document.body.querySelectorAll('*')].filter(el=>!el.closest('script,style,svg *'));
        const rules=[];
        const variants=[':hover',':focus',':focus-visible',':active','::selection','::placeholder'];
        const scratch=document.createElement('span');
        scratch.style.display='none';
        document.body.append(scratch);
        function collect(sheet) {
          for (const rule of sheet) {
            if (rule.selectorText?.includes('.') && rule.style) rules.push(rule);
            if (rule instanceof CSSMediaRule && matchMedia(rule.conditionText).matches) collect(rule.cssRules);
          }
        }
        for (const sheet of document.styleSheets) {
          try { collect(sheet.cssRules); } catch { /* External font declarations have no layout rules. */ }
        }
        const result=elements.map((el,index)=>{
          const computed=getComputedStyle(el);
          const tag=el.tagName.toLowerCase();
          const values={};
          const special={};
          const borders=new Set();
          const variantVariables={};
          for(const rule of rules) {
            const variant=variants.find(pseudo=>rule.selectorText.endsWith(pseudo) && !rule.selectorText.endsWith('\\'+pseudo));
            const selector=variant?rule.selectorText.slice(0,-variant.length):rule.selectorText;
            if(!el.matches(selector)) continue;
            const target=variant?(special[variant]??={}):values;
            for(const prop of rule.style) {
              if(prop.startsWith('--')) {
                if(variant) (variantVariables[variant]??={})[prop]=rule.style.getPropertyValue(prop);
                continue;
              }
              const val=rule.style.getPropertyValue(prop);
              const resolved=val.includes('var(') && !variant ? computed.getPropertyValue(prop).trim() : val;
              if(!resolved) continue;
              if(!variant && /^border(?:-(left|right|top|bottom))?-width$/.test(prop)){
                const side=prop.match(/^border-(left|right|top|bottom)-width$/)?.[1];
                for(const name of side?[side]:['top','right','bottom','left']) borders.add(name);
                continue;
              }
              delete target[prop];
              target[prop]=resolved;
            }
          }
          for(const [variant,properties] of Object.entries(special)) {
            scratch.style.cssText='display:none';
            const variables=variantVariables[variant]??{};
            const keys=new Set();
            for(const value of [...Object.values(properties),...Object.values(variables)]){
              for(const match of value.matchAll(/var\((--[a-z0-9-]+)/g)) keys.add(match[1]);
            }
            for(const prop of keys) scratch.style.setProperty(prop,computed.getPropertyValue(prop));
            for(const [prop,value] of Object.entries(variables)) scratch.style.setProperty(prop,value);
            for(const [prop,value] of Object.entries(properties)){
              if(!value.includes('var(')) continue;
              scratch.style.setProperty('--bench-resolved-value',value);
              const resolved=getComputedStyle(scratch).getPropertyValue('--bench-resolved-value').trim();
              if(resolved) properties[prop]=resolved;
              else delete properties[prop];
            }
            if(!Object.keys(properties).length) delete special[variant];
          }
          for(const side of borders) {
            for(const field of ['width','style','color']){
              const prop='border-'+side+'-'+field;
              values[prop]=computed.getPropertyValue(prop);
            }
          }
          if (index===0) {
            values['font-family']=computed.fontFamily.startsWith('ui-sans-serif, system-ui')?'system-ui':computed.fontFamily;
            values['font-size']='16px';
            values['line-height']='1.5';
            values['min-height']='100vh';
            if(computed.direction==='rtl') values.direction='rtl';
          }
          if (['a','h1','h2','h3','h4','h5','h6','button','label','input','textarea','select','option'].includes(tag)) {
            values.color??='inherit';
            values['font-family']??='inherit';
            values['font-size']??='inherit';
            values['font-weight']??='inherit';
            values['line-height']??='inherit';
          }
          if (tag==='a') values['text-decoration']??='inherit';
          if (['ul','ol'].includes(tag)) values['list-style']??='none';
          if (['input','textarea','select','button'].includes(tag)) {
            values['background-color']??=computed.backgroundColor;
            if(!borders.size) values['border-width']=computed.borderTopWidth;
          }
          if(tag==='textarea' || tag==='select' || tag==='input' || tag==='button') {
            values['vertical-align']??=computed.verticalAlign;
            if(tag==='textarea') values.resize??=computed.resize;
          }
          if (tag==='th' || tag==='td') values['text-align']??='inherit';
          if(tag==='table') { values['border-collapse']='collapse'; values['border-color']='inherit'; values['text-indent']='0'; }
          if(tag==='img' || tag==='svg'){ values.display??='block'; values['vertical-align']??='middle'; }
          const ref={};
          for(const prop of ['display','font-family','font-size','font-weight','line-height','color','background-color','border-color','text-align'])
            ref[prop]=computed.getPropertyValue(prop);
          const rect=el.getBoundingClientRect();
          return {tag,hint:el.id||[...el.classList].filter(c=>!c.includes(':')&&/^[a-z][a-z0-9-]+$/.test(c)).slice(0,3).join('-'),values,special,ref,rect:[rect.x,rect.y,rect.width,rect.height]};
        });
        scratch.remove();
        return result;
      }));
    }
    const names=[];
    const classes=new Map();
    const css=widths.map(()=>[]);
    const variantsOrder=[':hover',':focus',':focus-visible',':active','::selection','::placeholder'];
    const cssRule=(selector,values)=>selector+'{'+Object.entries(values).map(([k,v])=>k+':'+v).join(';')+'}';
    const inherit=new Set(['font-family','font-size','font-weight','line-height','color','text-align','letter-spacing','word-spacing','white-space','list-style-type']);
    const fallback=(prop,state)=> {
      if(prop==='display') return state.ref.display;
      if(prop==='position') return 'static';
      if(prop==='grid-column' || prop==='grid-row') return 'auto';
      if(prop==='grid-template-columns' || prop==='grid-template-rows') return 'none';
      if(prop==='order') return '0';
      if(prop==='align-items') return 'normal';
      if(prop==='justify-content') return 'normal';
      if(prop==='flex-direction') return 'row';
      if(prop==='flex-wrap') return 'nowrap';
      if(prop==='overflow') return 'visible';
      if(prop==='max-width' || prop==='max-height') return 'none';
      if(prop==='width' || prop==='height') return 'auto';
      if(prop==='min-width' || prop==='min-height') return '0';
      if(prop.startsWith('margin') || prop.startsWith('padding') || prop.includes('gap') || prop.endsWith('-width')) return '0px';
      return inherit.has(prop)?'inherit':'unset';
    };
    for(let i=0;i<states[0].length;i++){
      const rows=states.map(items=>items[i]);
      const sets=rows.map(({values,special})=>({values,special}));
      const key=JSON.stringify(sets);
      if(classes.has(key)){ names.push(classes.get(key)); continue; }
      const {tag,hint}=rows[0];
      const name=prefix+(i===0?'page':tag+(hint?'-'+hint:'')+'-'+i);
      names.push(name);
      classes.set(key,name);
      for(let breakpoint=0;breakpoint<widths.length;breakpoint++) {
        const {values,special}=sets[breakpoint];
        const diff={};
        const previous=sets[breakpoint-1]?.values??{};
        for(const [prop,value] of Object.entries(values)) if(previous[prop]!==value) diff[prop]=value;
        for(const prop of Object.keys(previous)) if(!(prop in values)) diff[prop]=fallback(prop,rows[breakpoint]);
        if(Object.keys(diff).length) css[breakpoint].push(cssRule('.'+name,diff));
        for(const variant of variantsOrder) {
          if(special[variant] && JSON.stringify(special[variant])!==JSON.stringify(sets[breakpoint-1]?.special[variant]))
            css[breakpoint].push(cssRule('.'+name+variant,special[variant]));
        }
      }
    }
    const html=await page.evaluate(({names,id,prefix})=>{
      const elements=[document.body,...document.body.querySelectorAll('*')].filter(el=>!el.closest('script,style,svg *'));
      for(let index=0;index<elements.length;index++){
        const el=elements[index];
        el.setAttribute('class',names[index]);
        el.setAttribute('data-bench-node',index);
        if(el.id) el.id=prefix+el.id;
        if(el.getAttribute('href')?.startsWith('#') && el.getAttribute('href').length>1)
          el.setAttribute('href','#'+prefix+el.getAttribute('href').slice(1));
        for(const attr of ['for','aria-labelledby','aria-describedby']){
          if(el.hasAttribute(attr)) el.setAttribute(attr,el.getAttribute(attr).split(/\s+/).map(key=>prefix+key).join(' '));
        }
        if(el.localName==='img' && el.getAttribute('src')?.startsWith('data:image/svg+xml,')) {
          const svg=new DOMParser().parseFromString(decodeURIComponent(el.getAttribute('src').split(',').slice(1).join(',')),'image/svg+xml').documentElement;
          svg.setAttribute('class',names[index]);
          svg.setAttribute('data-bench-node',index);
          svg.setAttribute('role','img');
          svg.setAttribute('aria-label',el.alt);
          el.replaceWith(svg);
        }
      }
      const wrapper=document.createElement('div');
      for(const attr of document.body.attributes) wrapper.setAttribute(attr.name,attr.value);
      if(document.documentElement.dir) wrapper.dir=document.documentElement.dir;
      wrapper.lang=document.documentElement.lang;
      for(const el of document.body.querySelectorAll('script,style')) el.remove();
      wrapper.innerHTML=document.body.innerHTML;
      return wrapper.outerHTML;
    },{names,id,prefix});
    const sheet=css.map((rules,index)=>rules.length?(index?breakpoints[index].mediaQuery+'{\n'+rules.join('\n')+'\n}':rules.join('\n')):'').join('\n');
    fs.writeFileSync(dir+'/fragment-'+id+'.html','<style>\n'+sheet+'\n</style>\n'+html);
    fs.writeFileSync(dir+'/reference-'+id+'.json',JSON.stringify({states,names}));
    console.log(id,classes.size,sheet.length,html.length);
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
