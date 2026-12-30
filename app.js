const $=s=>document.querySelector(s), view=$('#view');
const FSU='https://go.openathens.net/redirector/fsu.edu?url=';
const FILES=['./','index.html','app.js','pdf.js','pdf-worker.js','fonts.json','manifest.webmanifest','icon-180.png','icon-512.png'];
const STATUS={todo:'To read',reading:'Reading',done:'Read'};
const standalone=()=>navigator.standalone===true||matchMedia('(display-mode: standalone)').matches;
const isIOS=/iPhone|iPad|iPod/.test(navigator.userAgent);

/* ---------- small helpers ---------- */
function h(tag,props={},...kids){
  const e=document.createElement(tag);
  for(const[k,v]of Object.entries(props)){
    if(v==null||v===false)continue;
    if(k.startsWith('on'))e.addEventListener(k.slice(2),v);
    else if(k==='class')e.className=v;
    else if(k==='value')e.value=v;
    else e.setAttribute(k,v===true?'':v);
  }
  for(const k of kids.flat(9))if(k!=null&&k!==false)e.append(k);
  return e;
}
const show=(...k)=>view.replaceChildren(...k.flat(9).filter(x=>x!=null&&x!==false&&x!==''));
let tt;function toast(m,ms=3500){const t=$('#toast');t.textContent=m;t.hidden=false;clearTimeout(tt);tt=setTimeout(()=>t.hidden=true,ms)}
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const mb=n=>n<1e6?Math.max(1,Math.round(n/1e3))+' KB':(n/1e6).toFixed(n<1e7?1:0)+' MB';
const who=p=>!p.authors?.length?'':p.authors.length>2?p.authors[0].split(' ').slice(0,-1).join(' ')+' et al.':p.authors.map(a=>a.includes(' ')?a.split(' ').slice(0,-1).join(' '):a).join(' & ');
const meta=p=>[who(p),p.year,p.journal].filter(Boolean).join(' · ');
const cleanDoi=d=>(d||'').trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i,'').replace(/^doi:\s*/i,'').toLowerCase();

/* ---------- storage (on this phone) ---------- */
const dbp=new Promise((ok,no)=>{const r=indexedDB.open('quil',1);
  r.onupgradeneeded=()=>{r.result.createObjectStore('papers',{keyPath:'id'});r.result.createObjectStore('files')};
  r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
async function tx(stores,mode,fn){const db=await dbp;return new Promise((ok,no)=>{const t=db.transaction(stores,mode);let out;
  const r=fn(t);if(r)r.onsuccess=()=>out=r.result;t.oncomplete=()=>ok(out);t.onerror=t.onabort=()=>no(t.error)})}
const papers=new Map();
const getFile=id=>tx('files','readonly',t=>t.objectStore('files').get(id));
async function save(p){p.updated=Date.now();papers.set(p.id,p);await tx('papers','readwrite',t=>{t.objectStore('papers').put(p)})}
async function putPdf(p,buf){
  const q={...p,hasPdf:true,size:buf.byteLength,updated:Date.now()};
  await tx(['papers','files'],'readwrite',t=>{t.objectStore('files').put(buf,q.id);t.objectStore('papers').put(q)});
  papers.set(q.id,Object.assign(p,q));
  navigator.storage?.persist?.().catch(()=>{});
}
async function remove(id){await tx(['papers','files'],'readwrite',t=>{t.objectStore('papers').delete(id);t.objectStore('files').delete(id)});papers.delete(id)}

/* ---------- PubMed ---------- */
const EU='https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
let lastCall=0;
async function eu(path,params){
  const wait=lastCall+350-Date.now();lastCall=Math.max(Date.now(),lastCall+350);if(wait>0)await new Promise(r=>setTimeout(r,wait));
  const c=new AbortController(),to=setTimeout(()=>c.abort(),20000);
  try{const r=await fetch(EU+path+'?'+new URLSearchParams({db:'pubmed',tool:'quil_reader',...params}),{signal:c.signal});
    if(!r.ok)throw Error('PubMed returned '+r.status);return await r.text()}finally{clearTimeout(to)}
}
export function parsePubmed(xml){
  const d=new DOMParser().parseFromString(xml,'text/xml');
  return[...d.querySelectorAll('PubmedArticle')].map(a=>{
    const t=s=>a.querySelector(s)?.textContent.replace(/\s+/g,' ').trim()||'';
    const id=k=>a.querySelector(`PubmedData > ArticleIdList > ArticleId[IdType="${k}"]`)?.textContent.trim()||'';
    return{pmid:t('MedlineCitation > PMID'),title:(t('Article > ArticleTitle')||t('Article > VernacularTitle')).replace(/\.$/,''),
      authors:[...a.querySelectorAll('Article > AuthorList > Author')].map(x=>{const g=s=>x.querySelector(s)?.textContent||'';return g('LastName')?(g('LastName')+' '+g('Initials')).trim():g('CollectiveName')}).filter(Boolean),
      journal:t('Journal > ISOAbbreviation')||t('Journal > Title'),
      year:(t('JournalIssue > PubDate > Year')||t('JournalIssue > PubDate > MedlineDate')).slice(0,4),
      doi:cleanDoi(id('doi')||t('Article > ELocationID[EIdType="doi"]')),pmcid:id('pmc'),
      abstract:[...a.querySelectorAll('Article > Abstract > AbstractText')].map(x=>(x.getAttribute('Label')?x.getAttribute('Label')+': ':'')+x.textContent.replace(/\s+/g,' ').trim()).join('\n\n')}
  })}
async function pubmed(term,start=0,sort='relevance',n=20){
  const s=JSON.parse(await eu('esearch.fcgi',{term,retmode:'json',retmax:n,retstart:start,sort})).esearchresult;
  if(!s||s.ERROR)throw Error('PubMed could not run that search');
  const ids=s.idlist||[];if(!ids.length)return{count:+s.count||0,next:start,items:[]};
  const items=parsePubmed(await eu('efetch.fcgi',{id:ids.join(','),retmode:'xml'}));
  items.sort((a,b)=>ids.indexOf(a.pmid)-ids.indexOf(b.pmid));
  return{count:+s.count,next:start+ids.length,items};
}
async function byDoi(doi){const r=await pubmed(`"${doi}"[doi]`,0,'relevance',3);return r.items.find(x=>x.doi===doi)}
const findSaved=x=>[...papers.values()].find(p=>(x.pmid&&p.pmid===x.pmid)||(x.doi&&p.doi===x.doi));
const blank=o=>({id:uid(),title:'Untitled',authors:[],journal:'',year:'',doi:'',pmid:'',pmcid:'',abstract:'',tags:[],status:'todo',notes:'',added:Date.now(),hasPdf:false,...o});

/* ---------- PDF engine ---------- */
let pdfjs,fonts;
class Fonts{async fetch({filename}){fonts??=await(await fetch('fonts.json')).json();const b=atob(fonts[filename]);return Uint8Array.from(b,c=>c.charCodeAt(0))}}
async function openPdf(buf){
  if(!pdfjs){pdfjs=await import('./pdf.js');pdfjs.GlobalWorkerOptions.workerSrc=new URL('pdf-worker.js',location.href).href}
  return pdfjs.getDocument({data:new Uint8Array(buf.slice(0)),isEvalSupported:false,useWorkerFetch:false,standardFontDataUrl:'fonts/',StandardFontDataFactory:Fonts}).promise;
}
async function inspect(buf){
  const doc=await openPdf(buf);let text='',info={};
  try{info=(await doc.getMetadata()).info||{}}catch{}
  try{const c=await(await doc.getPage(1)).getTextContent();text=c.items.map(i=>i.str+(i.hasEOL?'\n':'')).join('')}catch{}
  const m=text.match(/\b10\.\d{4,9}\/[^\s"<>]+/);
  const out={pages:doc.numPages,doi:m?cleanDoi(m[0].replace(/[.,;:)\]]+$/,'')):'',title:/\s/.test((info.Title||'').trim())&&info.Title.length>12&&!/^(microsoft word|untitled)|\.(docx?|pdf|indd|qxd)$/i.test(info.Title)?info.Title.trim():''};
  await doc.destroy();return out;
}
async function importFiles(files,target){
  let ok=0,last,bad=[];
  if(target)files=files.slice(0,1);
  for(const f of files){
    toast(`Saving ${f.name}…`,60000);
    let buf,x;
    try{buf=await f.arrayBuffer();x=await inspect(buf)}
    catch(e){bad.push(f.name+(e?.name==='PasswordException'?' (password protected)':' (not a readable PDF)'));continue}
    try{
      let p=target||(x.doi?findSaved({doi:x.doi}):null);
      if(p&&p.hasPdf&&!target){bad.push(f.name+' (already in your library)');last=p;continue}
      const isNew=!p;
      p??=blank({title:x.title||f.name.replace(/\.pdf$/i,'').replace(/_/g,' '),doi:x.doi});
      p.pages=x.pages;p.pos=0;p.page=1;
      await putPdf(p,buf);ok++;last=p;
      if(isNew&&x.doi&&navigator.onLine){try{const r=await byDoi(x.doi);if(r){Object.assign(p,r);await save(p)}}catch{}}
    }catch(e){bad.push(f.name+(e?.name==='QuotaExceededError'?' (phone storage is full)':' (could not be saved)'))}
  }
  toast(bad.length?`${ok} saved. Not saved: ${bad.join(', ')}`:ok===1?'PDF saved on this phone':`${ok} PDFs saved on this phone`,bad.length?8000:3500);
  if(files.length===1&&last&&location.hash!=='#p/'+last.id)go('p/'+last.id);else render();
}
$('#toast').onclick=e=>e.currentTarget.hidden=true;
let pickFor=null;
const pickPdf=t=>{pickFor=t||null;$('#pick').value='';$('#pick').click()};
$('#pick').onchange=e=>{const f=[...e.target.files];if(f.length)importFiles(f,pickFor)};

/* ---------- screens ---------- */
const go=r=>{location.hash='#'+r};
const lib={q:'',f:'all',tag:'',sort:'added'};
const find={q:'',free:false,sort:'relevance',items:[],count:0,next:0,state:'idle'};
let scrollMem={};
function installNote(){return isIOS&&!standalone()&&h('div',{class:'note'},h('strong',{},'Add Quil to your Home Screen first. '),'Tap Share, then Add to Home Screen, and open it from there. Papers saved here in Safari won’t show up in the Home Screen app.')}
function row(p,extra){return h('li',{},h('button',{class:'item',onclick:()=>go('p/'+p.id)},h('b',{},p.title),
  h('span',{class:'m'},meta(p)),
  h('span',{class:'m'},p.hasPdf?h('span',{class:'on'},'PDF on this phone'):'No PDF yet',' · ',STATUS[p.status],p.tags.length?' · '+p.tags.join(', '):''),
  p.hasPdf&&p.pos>0.01&&p.status!=='done'&&h('span',{class:'bar'},h('i',{style:`width:${Math.min(100,Math.round(p.pos*100))}%`}))))}
function library(){
  const box=h('div');
  const draw=()=>{
    const q=lib.q.toLowerCase().split(/\s+/).filter(Boolean);
    const l=[...papers.values()].filter(p=>(lib.f==='all'||(lib.f==='pdf'?p.hasPdf:p.status===lib.f))&&(!lib.tag||p.tags.includes(lib.tag))&&
      q.every(w=>[p.title,p.authors.join(' '),p.journal,p.year,p.tags.join(' '),p.notes,p.abstract].join(' ').toLowerCase().includes(w)));
    l.sort(lib.sort==='title'?(a,b)=>a.title.localeCompare(b.title):lib.sort==='year'?(a,b)=>(+b.year||0)-(+a.year||0):lib.sort==='opened'?(a,b)=>(b.opened||0)-(a.opened||0):(a,b)=>b.added-a.added);
    box.replaceChildren(l.length?h('ul',{class:'list'},l.map(p=>row(p))):
      h('div',{class:'empty'},papers.size?h('p',{},'No papers match these filters.'):[h('p',{},h('strong',{},'Your library is empty.')),h('p',{class:'mute'},'Add PDFs from Files, or search PubMed in Find.')]));
  };
  const chip=(label,on,fn)=>h('button',{class:'chip','aria-pressed':String(on),onclick:()=>{fn();render()}},label);
  const tags=[...new Set([...papers.values()].flatMap(p=>p.tags))].sort((a,b)=>a.localeCompare(b));
  if(lib.tag&&!tags.includes(lib.tag))lib.tag='';
  show(h('div',{class:'row'},h('h1',{class:'grow'},'Library'),h('button',{class:'btn pri',onclick:()=>pickPdf()},'Add PDFs')),
    installNote()||'',
    h('input',{type:'search',placeholder:'Search titles, authors, notes','aria-label':'Search library',value:lib.q,oninput:e=>{lib.q=e.target.value;draw()}}),
    h('div',{class:'chips'},[['all','All'],['pdf','PDF saved'],['todo','To read'],['reading','Reading'],['done','Read']].map(([k,n])=>chip(n,lib.f===k,()=>lib.f=k))),
    tags.length?h('div',{class:'chips'},tags.map(t=>chip(t,lib.tag===t,()=>lib.tag=lib.tag===t?'':t))):'',
    papers.size>1?h('select',{'aria-label':'Sort',style:'margin-top:8px',onchange:e=>{lib.sort=e.target.value;draw()}},[['added','Recently added'],['opened','Recently opened'],['title','Title A–Z'],['year','Newest published']].map(([k,n])=>h('option',{value:k,selected:lib.sort===k},n))):'',
    box);
  draw();
}
let searchNo=0;
async function runSearch(more){
  const q=find.q.trim();if(!q)return;
  const no=++searchNo;
  if(!more){find.items=[];find.next=0;find.count=0}
  find.state='busy';drawFind();
  /* PubMed splits a phrase into loose words, so try the exact phrase first */
  const run=t=>pubmed(find.free?`(${t}) AND free full text[sb]`:t,find.next,find.sort);
  try{let r;
    if(!more){find.phrase=false;
      if(!find.loose&&/^[\p{L}\p{N}' -]+$/u.test(q)&&/\s/.test(q)&&!/\b(AND|OR|NOT)\b/.test(q)){r=await run(`"${q}"[tiab]`);if(no!==searchNo)return;find.phrase=r.count>=5;if(!find.phrase)r=null}}
    r??=await run(find.phrase?`"${q}"[tiab]`:q);
    if(no!==searchNo)return;
    find.items.push(...r.items);find.next=r.next;find.count=r.count;find.state='ok'}
  catch{if(no!==searchNo)return;find.state=navigator.onLine?'err':'off'}
  drawFind();
}
function drawFind(){
  const box=$('#results');if(!box)return;
  box.replaceChildren(...[
    find.state==='ok'&&h('p',{class:'mute',style:'margin-top:14px'},find.count?`${find.count.toLocaleString()} results`:'No results. Try fewer or broader words.',find.phrase&&' for this exact phrase. ',find.phrase&&h('button',{class:'back',style:'padding:0;font-size:14px',onclick:()=>{find.loose=true;runSearch()}},'Search the words separately')),
    find.items.length&&h('ul',{class:'list'},find.items.map((x,i)=>{const s=findSaved(x);
      const abs=h('div',{class:'abs',hidden:true,style:'padding:0 16px 14px'},x.abstract||'PubMed has no abstract for this paper.');
      const b=h('button',{class:'btn'+(s?'':' pri'),onclick:async()=>{const have=findSaved(x);if(have)return go('p/'+have.id);await save(blank(x));b.textContent='Open';b.className='btn';toast('Saved to your library. Add the PDF to read it offline.')}},s?'Open':'Save');
      return h('li',{},h('button',{class:'item','aria-expanded':'false',onclick:e=>{abs.hidden=!abs.hidden;e.currentTarget.setAttribute('aria-expanded',String(!abs.hidden))}},h('b',{},x.title),h('span',{class:'m'},meta(x)),x.pmcid&&h('span',{class:'m on'},'Free PDF likely')),abs,h('div',{style:'padding:0 16px 14px'},b))})),
    find.state==='busy'&&h('p',{class:'empty mute'},'Searching PubMed…'),
    find.state==='err'&&h('p',{class:'note',style:'margin-top:14px'},'PubMed didn’t respond. Wait a moment, then search again.'),
    find.state==='off'&&h('p',{class:'note',style:'margin-top:14px'},'You’re offline. Search needs a connection, but everything in your library still opens.'),
    find.state==='ok'&&find.next<find.count&&find.next<9000&&h('button',{class:'btn full',onclick:()=>runSearch(true)},'Show more')
  ].filter(Boolean));
}
function finder(){
  show(h('h1',{},'Find'),installNote()||'',
    h('form',{class:'row',onsubmit:e=>{e.preventDefault();document.activeElement.blur();find.loose=false;runSearch()}},
      h('input',{type:'search',placeholder:'Topic, author, title or DOI','aria-label':'Search PubMed',value:find.q,enterkeyhint:'search',autocapitalize:'off',oninput:e=>find.q=e.target.value}),h('button',{class:'btn pri'},'Search')),
    h('div',{class:'chips'},
      h('button',{class:'chip','aria-pressed':String(find.free),onclick:e=>{find.free=!find.free;e.target.setAttribute('aria-pressed',String(find.free));runSearch()}},'Free full text'),
      h('button',{class:'chip','aria-pressed':String(find.sort==='pub_date'),onclick:e=>{find.sort=find.sort==='pub_date'?'relevance':'pub_date';e.target.setAttribute('aria-pressed',String(find.sort==='pub_date'));runSearch()}},'Newest first'),
      h('a',{class:'chip',style:'color:inherit;text-decoration:none;line-height:26px',target:'_blank',rel:'noopener',href:'https://scholar.google.com/',onclick:e=>{e.currentTarget.href='https://scholar.google.com/scholar?q='+encodeURIComponent(find.q)}},'Google Scholar ↗')),
    h('div',{id:'results'}));
  drawFind();
}
function link(label,href,pri){return h('a',{class:'btn full'+(pri?' pri':''),href,target:'_blank',rel:'noopener'},label)}
function detail(id){
  const p=papers.get(id);if(!p)return go('library');
  const page=p.doi?'https://doi.org/'+encodeURI(p.doi):p.pmid?`https://pubmed.ncbi.nlm.nih.gov/${p.pmid}/`:'';
  let nt;const saveSoon=()=>{clearTimeout(nt);nt=setTimeout(()=>save(p),400)};
  const share=h('button',{class:'btn grow',disabled:true},'Share PDF');
  if(p.hasPdf&&navigator.canShare)getFile(id).then(buf=>{if(!buf)return;
    const f=new File([buf],(p.title.replace(/[^\p{L}\p{N} ._-]/gu,'').slice(0,80).trim()||'paper')+'.pdf',{type:'application/pdf'});
    if(navigator.canShare({files:[f]})){share.disabled=false;share.onclick=()=>navigator.share({files:[f]}).catch(()=>{})}});
  show(
    h('button',{class:'back',onclick:()=>history.length>1?history.back():go('library')},'‹ Back'),
    h('div',{class:'title'},p.title),
    h('p',{class:'mute'},[p.authors.join(', '),p.journal,p.year].filter(Boolean).join(' · ')),
    p.hasPdf?h('div',{class:'card'},h('button',{class:'btn pri full',onclick:()=>go('r/'+id)},p.pos>0.01?`Continue on page ${p.page}`:'Read PDF'),
        h('p',{class:'mute',style:'margin:10px 0'},h('span',{class:'on'},'On this phone'),` · ${p.pages||'?'} pages · ${mb(p.size||0)}`),
        h('div',{class:'row'},share,h('button',{class:'btn grow',onclick:()=>pickPdf(p)},'Replace PDF')))
      :h('div',{class:'card'},h('strong',{},'Get the PDF for offline reading'),
        h('p',{class:'mute',style:'margin:6px 0 12px'},'1. Open the paper and save its PDF to Files (Share, then Save to Files).'),
        h('div',{style:'display:grid;gap:8px'},
          p.pmcid&&link('Open free PDF',`https://pmc.ncbi.nlm.nih.gov/articles/${p.pmcid}/pdf/`),
          page&&link('Open through FSU',FSU+encodeURIComponent(page)),
          page&&link('Open publisher page',page),
          link('Look it up in Google Scholar','https://scholar.google.com/scholar?q='+encodeURIComponent(p.doi||p.title))),
        h('p',{class:'mute',style:'margin:14px 0 8px'},'2. Come back here and add it.'),
        h('button',{class:'btn pri full',onclick:()=>pickPdf(p)},'Add the PDF')),
    h('label',{for:'st'},'Status'),h('select',{id:'st',onchange:e=>{p.status=e.target.value;save(p)}},Object.entries(STATUS).map(([k,n])=>h('option',{value:k,selected:p.status===k},n))),
    h('label',{for:'tg'},'Tags or projects, separated by commas'),h('input',{id:'tg',value:p.tags.join(', '),placeholder:'F31, inertia manuscript',autocapitalize:'off',oninput:e=>{p.tags=[...new Set(e.target.value.split(',').map(s=>s.trim()).filter(Boolean))];saveSoon()}}),
    h('label',{for:'no'},'Notes'),h('textarea',{id:'no',value:p.notes,oninput:e=>{p.notes=e.target.value;saveSoon()}}),
    p.abstract?[h('h2',{},'Abstract'),h('div',{class:'abs'},p.abstract)]:'',
    h('h2',{},'More'),h('div',{style:'display:grid;gap:8px'},
      h('button',{class:'btn full',onclick:()=>go('e/'+id)},'Edit details'),
      p.doi&&h('button',{class:'btn full',onclick:async e=>{const b=e.currentTarget;b.disabled=true;b.textContent='Looking up…';
        try{const r=await byDoi(p.doi);if(r){Object.assign(p,r);await save(p);toast('Details updated from PubMed')}else toast('PubMed doesn’t list this DOI. You can edit the details by hand.')}
        catch{toast(navigator.onLine?'PubMed didn’t respond. Try again in a moment.':'You’re offline. Try again when you’re connected.')}render()}},'Fill in details from PubMed'),
      h('button',{class:'btn full bad',onclick:async()=>{if(confirm('Delete this paper, its PDF and your notes from this phone? This can’t be undone.')){clearTimeout(nt);await remove(id);toast('Deleted');go('library')}}},'Delete paper'))
  );
}
function edit(id){
  const p=papers.get(id);if(!p)return go('library');
  const f={};const fld=(k,n,v)=>[h('label',{for:'e_'+k},n),f[k]=h('input',{id:'e_'+k,value:v||''})];
  show(h('button',{class:'back',onclick:()=>history.back()},'‹ Cancel'),h('h1',{},'Edit details'),
    fld('title','Title',p.title),fld('authors','Authors, separated by commas',p.authors.join(', ')),fld('journal','Journal',p.journal),fld('year','Year',p.year),fld('doi','DOI',p.doi),
    h('button',{class:'btn pri full',style:'margin-top:20px',onclick:async()=>{Object.assign(p,{title:f.title.value.trim()||'Untitled',authors:f.authors.value.split(',').map(s=>s.trim()).filter(Boolean),journal:f.journal.value.trim(),year:f.year.value.trim(),doi:cleanDoi(f.doi.value)});await save(p);history.back()}},'Save changes'));
}
async function offlineReady(){try{for(const f of FILES)if(!await caches.match(new URL(f,location.href).href))return false;return !!navigator.serviceWorker.controller}catch{return false}}
async function settings(){
  const st=h('p',{},'Checking…'),use=h('p',{class:'mute'}),bk=h('div');
  show(h('h1',{},'Settings'),installNote()||'',
    h('div',{class:'card'},h('strong',{},'Offline'),st,use),
    h('div',{class:'card'},h('strong',{},'Backup'),h('p',{class:'mute',style:'margin:6px 0 12px'},'Your papers are only on this phone. Deleting the app deletes them. A backup is one .zip with every PDF, your tags and your notes.'),bk),
    h('div',{class:'card'},h('strong',{},'Summaries with Claude'),h('p',{class:'mute',style:'margin:6px 0 0'},'Open a paper, tap Share PDF and choose Claude. Paste the summary into that paper’s notes to keep it offline.')));
  const wait=h('p',{class:'mute',role:'status'});
  const make=h('button',{class:'btn full',disabled:!papers.size,onclick:async()=>{make.disabled=true;wait.textContent='Preparing…';
    try{const blob=await backup();const name=`Quil backup ${new Date().toLocaleDateString('en-CA')}.zip`;const file=new File([blob],name,{type:'application/zip'});
      make.replaceWith(h('button',{class:'btn pri full',onclick:async()=>{
        if(isIOS&&navigator.canShare?.({files:[file]})){try{await navigator.share({files:[file]})}catch(e){if(e.name!=='AbortError')dl(blob,name)}}else dl(blob,name)}},`Save backup (${mb(blob.size)})`));wait.textContent='Ready. Save it to Files or iCloud Drive.'}
    catch{make.disabled=false;wait.textContent='The backup couldn’t be made. Close other apps and try again.'}}},'Make a backup');
  bk.append(h('div',{style:'display:grid;gap:8px'},make,h('button',{class:'btn full',onclick:()=>{$('#pickzip').value='';$('#pickzip').click()}},'Restore a backup')),wait);
  const n=[...papers.values()].filter(p=>p.hasPdf);
  use.textContent=`${n.length} PDF${n.length===1?'':'s'}, ${mb(n.reduce((s,p)=>s+(p.size||0),0))} on this phone`;
  const ready=await offlineReady();st.className=ready?'on':'';st.style.margin='6px 0';
  st.textContent=ready?'Ready. The app and your PDFs open with no connection.':'Not ready yet. Stay connected, then close and reopen the app.';
}
function dl(blob,name){const u=URL.createObjectURL(blob);h('a',{href:u,download:name}).click();setTimeout(()=>URL.revokeObjectURL(u),60000)}

/* ---------- backup: plain .zip ---------- */
const CRC=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xEDB88320^(n>>>1):n>>>1;return n>>>0});
const crc=b=>{let c=~0;for(let i=0;i<b.length;i++)c=CRC[(c^b[i])&255]^(c>>>8);return~c>>>0};
async function backup(){
  const parts=[],cen=[];let off=0,n=0;const enc=new TextEncoder();
  const add=(name,data)=>{const nm=enc.encode(name),c=crc(data),L=new DataView(new ArrayBuffer(30)),C=new DataView(new ArrayBuffer(46));
    L.setUint32(0,0x04034b50,true);C.setUint32(0,0x02014b50,true);C.setUint16(4,20,true);
    for(const[v,o]of[[L,4],[C,6]]){v.setUint16(o,20,true);v.setUint16(o+2,0x800,true);v.setUint16(o+8,0x21,true);v.setUint32(o+10,c,true);v.setUint32(o+14,data.length,true);v.setUint32(o+18,data.length,true);v.setUint16(o+22,nm.length,true)}
    C.setUint32(42,off,true);parts.push(L.buffer,nm,new Blob([data]));cen.push(C.buffer,nm);off+=30+nm.length+data.length;n++};
  const all=[...papers.values()];
  add('library.json',enc.encode(JSON.stringify({app:'quil',version:1,papers:all},null,1)));
  for(const p of all)if(p.hasPdf){const b=await getFile(p.id);if(!b)continue;add(`pdfs/${(p.title.replace(/[^\p{L}\p{N} _-]/gu,'').slice(0,60).trim()||'paper')} [${p.id}].pdf`,new Uint8Array(b))}
  const size=cen.reduce((s,x)=>s+x.byteLength,0),E=new DataView(new ArrayBuffer(22));
  E.setUint32(0,0x06054b50,true);E.setUint16(8,n,true);E.setUint16(10,n,true);E.setUint32(12,size,true);E.setUint32(16,off,true);
  return new Blob([...parts,...cen,E.buffer],{type:'application/zip'});
}
async function restore(file){
  const rd=async(a,b)=>new DataView(await file.slice(a,b).arrayBuffer());
  const tail=await rd(Math.max(0,file.size-65557),file.size);let i=tail.byteLength-22;
  while(i>=0&&tail.getUint32(i,true)!==0x06054b50)i--;if(i<0)throw 0;
  const n=tail.getUint16(i+10,true),cs=tail.getUint32(i+12,true),co=tail.getUint32(i+16,true),c=await rd(co,co+cs),ent=[];
  for(let k=0,o=0;k<n;k++){const nl=c.getUint16(o+28,true);
    ent.push({name:new TextDecoder().decode(new Uint8Array(c.buffer,o+46,nl)),method:c.getUint16(o+10,true),size:c.getUint32(o+20,true),off:c.getUint32(o+42,true)});
    o+=46+nl+c.getUint16(o+30,true)+c.getUint16(o+32,true)}
  const read=async e=>{const l=await rd(e.off,e.off+30),s=e.off+30+l.getUint16(26,true)+l.getUint16(28,true);let b=file.slice(s,s+e.size);
    return e.method===8?new Response(b.stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer():b.arrayBuffer()};
  const L=ent.find(e=>/(^|\/)library\.json$/.test(e.name)&&!e.name.includes('__MACOSX'));if(!L)throw 0;
  const data=JSON.parse(new TextDecoder().decode(await read(L)));if(data.app!=='quil')throw 0;
  let count=0;
  for(const raw of data.papers){
    const p=blank(raw),cur=papers.get(p.id),e=ent.find(e=>e.name.endsWith(`[${p.id}].pdf`)&&!e.name.includes('__MACOSX'));
    p.hasPdf=!!cur?.hasPdf;
    if(cur&&(cur.updated||0)>=(p.updated||0)&&(cur.hasPdf||!e))continue;
    const base=cur&&(cur.updated||0)>=(p.updated||0)?cur:p;
    if(e&&!cur?.hasPdf)await putPdf(base,await read(e));else await save(base);
    count++;
  }
  return count;
}
$('#pickzip').onchange=async e=>{const f=e.target.files[0];if(!f)return;toast('Restoring…',120000);
  try{const n=await restore(f);toast(n?`Restored ${n} paper${n===1?'':'s'}`:'Everything in that backup is already here')}catch(x){console.error(x);toast('That file isn’t a Quil backup, or it’s damaged.',6000)}render()};

/* ---------- reader ---------- */
const R=$('#reader'),S=$('#scroll'),P=$('#pages');
let rd=null;
async function openReader(id){
  const p=papers.get(id);if(!p?.hasPdf)return go('library');
  const me=rd={p,z:1,pages:[],doc:null};
  R.hidden=false;R.classList.remove('clean');R.classList.toggle('night',localStorage.night==='1');$('#sheet').hidden=true;
  $('#rtitle').textContent=p.title;$('#rpage').textContent='';$('#rmsg').textContent='Opening…';P.replaceChildren();document.body.style.overflow='hidden';
  try{
    const buf=await getFile(id);if(!buf)throw Error('missing');
    const doc=await openPdf(buf);if(rd!==me){doc.destroy();return}
    me.doc=doc;const v1=(await doc.getPage(1)).getViewport({scale:1});
    const small=doc.numPages<=100;
    const vs=await Promise.all(Array.from({length:doc.numPages},async(_,i)=>small?(await doc.getPage(i+1)).getViewport({scale:1}):v1));
    if(rd!==me)return;
    me.io=new IntersectionObserver(es=>{for(const e of es){const g=e.target._g;g.vis=e.isIntersecting;g.vis?paint(me,g):drop(g)}},{root:S,rootMargin:'70% 0px'});
    me.pages=vs.map((v,i)=>{const el=h('div',{class:'pg','aria-label':'Page '+(i+1)});const g=el._g={el,n:i+1,ar:v.height/v.width};P.append(el);return g});
    layout();$('#rmsg').textContent='';
    S.scrollTop=(p.pos||0)*P.offsetHeight;me.pages.forEach(g=>me.io.observe(g.el));
    p.pages=doc.numPages;p.opened=Date.now();if(p.status==='todo')p.status='reading';await save(p);where();
  }catch(e){console.error(e);if(rd===me)$('#rmsg').textContent='This PDF couldn’t be opened. Go back and add it again.'}
}
function layout(){const w=S.clientWidth*rd.z;P.style.width=w+'px';for(const g of rd.pages){g.el.style.height=w*g.ar+'px';g.el.style.marginBottom=w*.02+'px'}}
function drop(g){g.task?.cancel();g.task=null;g.w=0;const c=g.el.firstChild;if(c){c.width=c.height=0;c.remove()}}
async function paint(me,g){
  const w=Math.round(P.offsetWidth);if(g.w===w)return;g.w=w;g.task?.cancel();
  try{const pg=await me.doc.getPage(g.n);if(rd!==me||!g.vis||g.w!==w)return;
    const b=pg.getViewport({scale:1});let s=w/b.width*Math.min(devicePixelRatio||1,3);
    s=Math.min(s,Math.sqrt(7e6/(b.width*b.height)));
    const vp=pg.getViewport({scale:s}),c=document.createElement('canvas');c.width=Math.floor(vp.width);c.height=Math.floor(vp.height);
    const t=g.task=pg.render({canvasContext:c.getContext('2d',{alpha:false}),viewport:vp});await t.promise;
    if(rd!==me||!g.vis||g.w!==w){c.width=c.height=0;return}
    const old=g.el.firstChild;g.el.replaceChildren(c);if(old)old.width=old.height=0;
  }catch(e){if(e?.name!=='RenderingCancelledException'){console.error(e);g.w=0}}
}
function where(){
  if(!rd?.pages.length)return;const y=S.scrollTop+S.clientHeight*.4;let n=1;
  for(const g of rd.pages)if(g.el.offsetTop<=y-S.firstElementChild.offsetTop+0)n=g.n;else break;
  rd.n=n;$('#rpage').textContent=`${n} of ${rd.pages.length}`;$('#spage').textContent=`Mark p. ${n}`;
}
let st;
function keep(){if(!rd?.pages.length)return;const max=S.scrollHeight-S.clientHeight;rd.p.pos=S.scrollTop>=max-4&&max>0?1:S.scrollTop/P.offsetHeight;rd.p.page=rd.n||1;return save(rd.p)}
S.addEventListener('scroll',()=>{if(!rd)return;where();clearTimeout(st);st=setTimeout(keep,350)},{passive:true});
function zoom(z,cx=S.clientWidth/2,cy=S.clientHeight/2){
  if(!rd?.pages.length)return;z=Math.max(1,Math.min(4,z));const k=z/rd.z,pad=parseFloat(getComputedStyle(S).paddingTop);
  const x=S.scrollLeft+cx,y=S.scrollTop+cy-pad;rd.z=z;layout();P.style.transform='';
  S.scrollLeft=x*k-cx;S.scrollTop=y*k+pad-cy;rd.pages.forEach(g=>g.vis&&paint(rd,g));where();
}
/* pinch, double tap to zoom, single tap to hide the bars */
let pin=null,tap=null,tapT;
const mid=t=>({x:(t[0].clientX+t[1].clientX)/2,y:(t[0].clientY+t[1].clientY)/2,d:Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY)});
S.addEventListener('touchstart',e=>{
  if(e.touches.length===2&&rd?.pages.length){e.preventDefault();clearTimeout(tapT);tap=null;const m=mid(e.touches),pad=parseFloat(getComputedStyle(S).paddingTop);pin={...m,k:1};P.style.transformOrigin=`${S.scrollLeft+m.x}px ${S.scrollTop+m.y-pad}px`}
},{passive:false});
S.addEventListener('touchmove',e=>{if(pin&&e.touches.length===2){e.preventDefault();const m=mid(e.touches);pin.k=Math.max(1/rd.z*.8,Math.min(4/rd.z,m.d/pin.d));P.style.transform=`scale(${pin.k})`}},{passive:false});
const endPin=e=>{if(pin&&e.touches.length<2){const q=pin;pin=null;zoom(rd.z*q.k,q.x,q.y)}};
S.addEventListener('touchend',endPin);S.addEventListener('touchcancel',endPin);
document.addEventListener('gesturestart',e=>{if(!R.hidden)e.preventDefault()});
S.addEventListener('click',e=>{const now=Date.now();
  if(tap&&now-tap<300){clearTimeout(tapT);tap=null;zoom(rd.z>1.3?1:2,e.clientX,e.clientY)}
  else{tap=now;tapT=setTimeout(()=>{tap=null;R.classList.toggle('clean')},300)}});
$('#rin').onclick=()=>zoom(rd.z*1.35);$('#rout').onclick=()=>zoom(rd.z/1.35);
$('#rnight').onclick=()=>{localStorage.night=R.classList.toggle('night')?'1':'0'};
$('#rpage').onclick=()=>{if(!rd?.pages.length)return;const n=parseInt(prompt(`Go to page (1–${rd.pages.length})`,rd.n),10);const g=rd.pages[n-1];if(g)S.scrollTop=g.el.offsetTop+P.offsetTop-parseFloat(getComputedStyle(S).paddingTop)};
$('#rclose').onclick=()=>history.length>1?history.back():go('library');
$('#rnotes').onclick=()=>{if(!rd)return;$('#snotes').value=rd.p.notes;$('#sheet').hidden=false};
$('#snotes').oninput=e=>{if(rd){rd.p.notes=e.target.value;clearTimeout(st);st=setTimeout(keep,350)}};
$('#spage').onclick=()=>{const t=$('#snotes');t.value=(t.value.trimEnd()+`\np. ${rd.n}: `).trimStart();rd.p.notes=t.value;keep();t.focus()};
$('#sdone').onclick=()=>{keep();$('#sheet').hidden=true};
async function closeReader(){if(!rd)return;clearTimeout(st);const me=rd;const k=keep();rd=null;me.io?.disconnect();me.pages.forEach(drop);P.replaceChildren();me.doc?.destroy();R.hidden=true;document.body.style.overflow='';await k}
addEventListener('pagehide',()=>keep());document.addEventListener('visibilitychange',()=>{if(document.hidden)keep()});
let rw=innerWidth;addEventListener('resize',()=>{if(rd?.pages.length&&innerWidth!==rw){const f=S.scrollTop/P.offsetHeight;layout();S.scrollTop=f*P.offsetHeight;rd.pages.forEach(g=>g.vis&&paint(rd,g))}rw=innerWidth});

/* ---------- routing ---------- */
let cur='';
function render(){
  const[r,id]=(location.hash.slice(1)||'library').split('/');const full=location.hash;
  if(cur!==full){scrollMem[cur]=scrollY}
  if(r==='r'){cur=full;return void openReader(id)}
  closeReader();
  const same=cur===full,y=same?scrollY:(['library','find'].includes(r)?scrollMem[full]||0:0);cur=full;
  ({library,find:finder,settings,p:()=>detail(id),e:()=>edit(id)}[r]||library)();
  document.querySelectorAll('nav button').forEach(b=>b.dataset.go===(r==='p'||r==='e'?'library':r)?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current'));
  scrollTo(0,y);
}
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>go(b.dataset.go));
addEventListener('hashchange',render);
if('serviceWorker'in navigator)navigator.serviceWorker.register('sw.js').then(()=>navigator.serviceWorker.ready).then(()=>setTimeout(()=>location.hash==='#settings'&&render(),800)).catch(console.error);
try{for(const p of await tx('papers','readonly',t=>t.objectStore('papers').getAll()))papers.set(p.id,p);
  if(!location.hash)history.replaceState(null,'','#library');render()}
catch(e){console.error(e);show(h('h1',{},'Quil'),h('p',{class:'note'},'Storage is unavailable. Turn off Private Browsing, then reopen the app.'))}
