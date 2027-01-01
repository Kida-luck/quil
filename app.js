const $=s=>document.querySelector(s), view=$('#view');
const FSU='https://go.openathens.net/redirector/fsu.edu?url=';
const FILES=['./','index.html','app.js','pdf.js','pdf-worker.js','fonts.json','manifest.webmanifest','icon-180.png','icon-512.png'];
const VERSION='2.1';
const COLORS={yellow:'#ffe066',green:'#a5e8a0',blue:'#a9d4ff',pink:'#ffb8d2'};
const READ='~read';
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
let tt;function toast(m,ms=3500,act){const t=$('#toast');t.classList.toggle('up',!$('#reader').hidden);t.replaceChildren(h('span',{class:'grow'},m),act?h('button',{onclick:e=>{e.stopPropagation();t.hidden=true;act[1]()}},act[0]):'');t.hidden=false;clearTimeout(tt);tt=setTimeout(()=>t.hidden=true,ms)}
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
/* the folder list sits beside the PDFs under a reserved key, so older libraries open unchanged */
let folders=[];
const saveFolders=async()=>{folders=[...new Set(folders)].sort((a,b)=>a.localeCompare(b));await tx('files','readwrite',t=>{t.objectStore('files').put([...folders],'~folders')})};
async function setRead(p,on){if(on){if(p.status!=='done')p.was=p.status;p.status='done'}else p.status=p.was&&p.was!=='done'?p.was:p.pos>0?'reading':'todo';await save(p)}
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
/* ---------- OpenAlex: citation counts, journal impact, advanced filters ---------- */
const OA='https://api.openalex.org/',impact=new Map();
const PICK='id,doi,display_name,publication_year,cited_by_count,type,primary_location,best_oa_location,ids,authorships,abstract_inverted_index';
async function oa(path,params={}){
  const q=new URLSearchParams(params);if(localStorage.oaKey)q.set('api_key',localStorage.oaKey);
  const c=new AbortController(),to=setTimeout(()=>c.abort(),20000);
  try{const r=await fetch(OA+path+'?'+q,{signal:c.signal});
    if(r.status===404)return null;
    if(!r.ok){const e=Error('OpenAlex returned '+r.status);e.limit=[401,403,409,429].includes(r.status);throw e}
    return await r.json()}finally{clearTimeout(to)}
}
const sid=x=>x?.primary_location?.source?.id?.split('/').pop()||'';
const plain=t=>(t||'').replace(/<\/?[a-z][^>]*>/gi,'').replace(/\s+/g,' ').trim();
function shortName(n){const w=plain(n).split(' ');if(w.length>2&&/^(jr|sr|ii|iii|iv)\.?$/i.test(w.at(-1)))w.pop();const last=w.pop();return(last+' '+w.flatMap(x=>x.split('-')).map(x=>x[0]||'').join('').toUpperCase()).trim()}
function fromOA(x){
  const words=[];for(const[w,at]of Object.entries(x.abstract_inverted_index||{}))for(const i of at)words[i]=w;
  const src=x.primary_location?.source;
  return{title:plain(x.display_name)||'Untitled',authors:(x.authorships||[]).map(a=>shortName(a.author?.display_name||a.raw_author_name||'')).filter(Boolean),
    journal:src?.display_name||'',year:String(x.publication_year||''),doi:cleanDoi(x.doi),pmid:(x.ids?.pmid||'').split('/').pop(),pmcid:'',
    abstract:words.filter(w=>w!=null).join(' ').replace(/^abstract:?\s+/i,''),cites:x.cited_by_count??null,impact:impact.get(sid(x))??null,kind:x.type||'',pdfUrl:/^https:/.test(x.best_oa_location?.pdf_url||'')?x.best_oa_location.pdf_url:''};
}
async function loadImpact(list){
  const need=[...new Set(list.filter(x=>x.primary_location?.source?.type==='journal').map(sid))].filter(i=>i&&!impact.has(i));
  for(let i=0;i<need.length;i+=50){const part=need.slice(i,i+50),r=await oa('sources',{filter:'ids.openalex:'+part.join('|'),per_page:100,select:'id,summary_stats'});
    for(const s of r?.results||[])impact.set(s.id.split('/').pop(),s.summary_stats?.['2yr_mean_citedness']??null)}
}
async function journalIds(name){
  const r=await oa('sources',{search:name,filter:'type:journal',per_page:5,select:'id,display_name'}),l=r?.results||[];
  const n=t=>t.toLowerCase().replace(/&/g,'and').replace(/^the /,'').replace(/[^a-z0-9]+/g,' ').trim();
  const same=l.filter(x=>n(x.display_name)===n(name));return(same.length?same:l).map(x=>x.id.split('/').pop());
}
/* details from PubMed where it lists the paper, counts from OpenAlex */
async function lookup(doi){
  const[a,b]=await Promise.allSettled([byDoi(doi),(async()=>{const x=await oa('works/doi:'+encodeURIComponent(doi).replace(/%2F/gi,'/'),{select:PICK});if(!x)return null;await loadImpact([x]).catch(()=>{});return fromOA(x)})()]);
  if(a.status==='rejected'&&b.status==='rejected')throw a.reason;
  if(!a.value&&!b.value)return null;
  return{...(b.value||{}),...Object.fromEntries(Object.entries(a.value||{}).filter(([,v])=>v&&v.length))};
}
const findSaved=x=>[...papers.values()].find(p=>(x.pmid&&p.pmid===x.pmid)||(x.doi&&p.doi===x.doi));
const blank=o=>({id:uid(),title:'Untitled',authors:[],journal:'',year:'',doi:'',pmid:'',pmcid:'',abstract:'',tags:[],status:'todo',notes:'',added:Date.now(),hasPdf:false,folder:'',marks:[],...o});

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
      p??=blank({title:x.title||f.name.replace(/\.pdf$/i,'').replace(/_/g,' '),doi:x.doi,folder:here()});
      if(p.hasPdf&&p.marks.length&&!confirm('Replace this PDF? Your highlights stay on the same page positions, so they may not line up with a different version.')){toast('Kept the current PDF');return}
      p.pages=x.pages;p.pos=0;p.page=1;
      await putPdf(p,buf);ok++;last=p;
      if(isNew&&x.doi&&navigator.onLine){try{const r=await lookup(x.doi);if(r){Object.assign(p,r);await save(p)}}catch{}}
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
const lib={q:'',f:'all',tag:'',sort:'added',sel:null};
const here=()=>{const[r,id]=location.hash.slice(1).split('/');const f=r==='f'?decodeURIComponent(id||''):'';return folders.includes(f)?f:''};
const FILTERS={from:'',to:'',cites:'',impact:'',peer:false,review:false,free:false,pubmed:false,author:'',journal:'',where:'title_and_abstract'};
const find={q:'',sort:'',items:[],count:0,seen:0,page:0,next:0,state:'idle',src:'oa',open:false,...FILTERS};
let scrollMem={};
function installNote(){return isIOS&&!standalone()&&h('div',{class:'note'},h('strong',{},'Add Quil to your Home Screen first. '),'Tap Share, then Add to Home Screen, and open it from there. Papers saved here in Safari won’t show up in the Home Screen app.')}
const stats=p=>[p.cites!=null&&`Cited by ${p.cites.toLocaleString()}`,p.impact!=null&&`Journal impact ${p.impact.toFixed(1)}`].filter(Boolean).join(' · ');
function row(p,folder){
  const read=p.status==='done',sel=lib.sel,on=sel?.has(p.id);
  const b=h('button',{class:'item',role:sel?'checkbox':null,'aria-checked':sel?String(on):null,onclick:()=>{
      if(sel){on?sel.delete(p.id):sel.add(p.id);render()}else go('p/'+p.id)}},
    sel&&h('span',{class:'tick'+(on?' yes':'')},on?'✓':''),
    h('span',{class:'grow'},h('b',{},p.title),h('span',{class:'m'},meta(p)),
    h('span',{class:'m'},p.hasPdf?h('span',{class:'on'},'PDF on this phone'):'No PDF yet',' · ',STATUS[p.status],p.marks.length?` · ${p.marks.length} highlight${p.marks.length===1?'':'s'}`:'',p.folder&&p.folder!==folder?' · '+p.folder:'',p.tags.length?' · '+p.tags.join(', '):''),
    p.hasPdf&&p.pos>0.01&&!read&&h('span',{class:'bar'},h('i',{style:`width:${Math.min(100,Math.round(p.pos*100))}%`}))));
  const li=h('li',{class:'sw'},h('div',{class:'under'+(read?' back':''),'aria-hidden':'true'},read?'Mark unread':'Move to Read'),b);
  if(!sel)swipe(li,b,async()=>{const was=p.status,w2=p.was;await setRead(p,!read);render();
    toast(read?'Moved back to unread':'Moved to Read',5000,['Undo',async()=>{p.status=was;p.was=w2;await save(p);render()}])});
  return li;
}
/* swipe right on a paper. The first 24px at the screen edge stay with iOS for "back". */
function swipe(li,b,done){
  let x0,y0,dx=0,mode='',moved=false;
  li.addEventListener('touchstart',e=>{const t=e.touches[0];mode=e.touches.length>1||t.clientX<24?'no':'';x0=t.clientX;y0=t.clientY;dx=0;moved=false;b.style.transition=''},{passive:true});
  li.addEventListener('touchmove',e=>{if(mode==='no')return;const t=e.touches[0],mx=t.clientX-x0,my=t.clientY-y0;
    if(!mode){if(Math.abs(mx)<8&&Math.abs(my)<8)return;mode=mx>0&&mx>Math.abs(my)*1.3?'yes':'no';if(mode==='no')return}
    e.preventDefault();moved=true;dx=Math.max(0,mx);b.style.transform=`translateX(${dx}px)`;li.classList.toggle('go',dx>li.clientWidth*.3)},{passive:false});
  const end=e=>{if(mode!=='yes')return;mode='';b.style.transition='transform .18s';
    if(e.type==='touchend'&&dx>li.clientWidth*.3){b.style.transform='translateX(100%)';setTimeout(done,170)}else{b.style.transform='';li.classList.remove('go')}};
  li.addEventListener('touchend',end);li.addEventListener('touchcancel',end);
  li.addEventListener('click',e=>{if(moved){e.stopPropagation();e.preventDefault();moved=false}},true);
}
async function newFolder(){const n=prompt('Name this folder')?.trim();if(!n)return'';
  const same=folders.find(f=>f.toLowerCase()===n.toLowerCase());if(same)return same;if(n===READ||n.toLowerCase()==='read'){toast('Read is already a folder. Choose another name.');return''}
  folders.push(n);await saveFolders();return n}
function chooseFolder(cur,cb){
  const d=h('dialog',{class:'pick','aria-label':'Choose a folder'});const pick=f=>{d.close();cb(f)};
  d.append(h('strong',{},'Move to folder'),h('div',{class:'opts'},folders.map(f=>h('button',{class:'btn full'+(f===cur?' pri':''),onclick:()=>pick(f)},f)),
    h('button',{class:'btn full',onclick:async()=>{const n=await newFolder();if(n)pick(n)}},'+ New folder'),
    h('button',{class:'btn full',onclick:()=>pick('')},'No folder')),h('button',{class:'btn full',onclick:()=>d.close()},'Cancel'));
  d.addEventListener('close',()=>d.remove());d.addEventListener('click',e=>{if(e.target===d)d.close()});document.body.append(d);d.showModal();
}
const folderIcon=()=>{const s=h('span',{class:'fi','aria-hidden':'true'});s.innerHTML='<svg class="ico" viewBox="0 0 24 24"><path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/></svg>';return s};
function library(folder=''){
  const isRead=folder===READ,main=!folder,all=[...papers.values()];
  if(folder&&!isRead&&!folders.includes(folder))return go('library');
  const scope=all.filter(p=>main||(isRead?p.status==='done':p.folder===folder));
  const box=h('div'),sel=lib.sel;let shown=[];
  const draw=()=>{
    const q=lib.q.toLowerCase().split(/\s+/).filter(Boolean);
    const l=shown=scope.filter(p=>(!main||q.length||p.status!=='done')&&(!main||lib.f==='all'||(lib.f==='pdf'?p.hasPdf:p.status===lib.f))&&(!lib.tag||p.tags.includes(lib.tag))&&
      q.every(w=>[p.title,p.authors.join(' '),p.journal,p.year,p.folder,p.tags.join(' '),p.notes,p.abstract,...p.marks.map(m=>m.text+' '+m.note)].join(' ').toLowerCase().includes(w)));
    l.sort(lib.sort==='title'?(a,b)=>a.title.localeCompare(b.title):lib.sort==='year'?(a,b)=>(+b.year||0)-(+a.year||0):lib.sort==='opened'?(a,b)=>(b.opened||0)-(a.opened||0):lib.sort==='cites'?(a,b)=>(b.cites??-1)-(a.cites??-1):(a,b)=>b.added-a.added);
    const none=!papers.size?[h('p',{},h('strong',{},'Your library is empty.')),h('p',{class:'mute'},'Add PDFs from Files, or search for papers in Find.')]
      :isRead&&!scope.length?h('p',{},'Swipe right on a paper in your library when you’ve read it, and it moves here.')
      :folder&&!scope.length?h('p',{},'This folder is empty. Tap Add PDFs, or use Select in your library to move papers here.')
      :main&&!q.length&&lib.f==='all'&&!lib.tag?h('p',{},'You’ve read everything. Finished papers are in the Read folder.'):h('p',{},'No papers match.');
    box.replaceChildren(l.length?h('ul',{class:'list'},l.map(p=>row(p,folder))):h('div',{class:'empty'},none));
  };
  const chip=(label,on,fn)=>h('button',{class:'chip','aria-pressed':String(on),onclick:()=>{fn();render()}},label);
  const tags=[...new Set(scope.flatMap(p=>p.tags))].sort((a,b)=>a.localeCompare(b));
  if(lib.tag&&!tags.includes(lib.tag))lib.tag='';
  const card=(name,to,n)=>h('button',{class:'fold',onclick:()=>go('f/'+encodeURIComponent(to))},folderIcon(),h('span',{class:'grow'},name),h('span',{class:'mute'},String(n)));
  show(folder?h('button',{class:'back',onclick:()=>{lib.sel=null;go('library')}},'‹ Library'):'',
    h('div',{class:'row'},h('h1',{class:'grow'},isRead?'Read':folder||'Library'),!isRead&&h('button',{class:'btn pri',onclick:()=>pickPdf()},'Add PDFs')),
    installNote(),
    main&&!sel&&h('div',{class:'folds'},folders.map(f=>card(f,f,all.filter(p=>p.folder===f).length)),card('Read',READ,all.filter(p=>p.status==='done').length),
      h('button',{class:'fold new',onclick:async()=>{const n=await newFolder();if(n)go('f/'+encodeURIComponent(n))}},'+ New folder')),
    h('input',{type:'search',placeholder:main?'Search titles, notes, highlights':'Search this folder','aria-label':'Search library',value:lib.q,oninput:e=>{lib.q=e.target.value;draw()}}),
    main&&h('div',{class:'chips'},[['all','All unread'],['pdf','PDF saved'],['todo','To read'],['reading','Reading']].map(([k,n])=>chip(n,lib.f===k,()=>lib.f=k))),
    tags.length?h('div',{class:'chips'},tags.map(t=>chip(t,lib.tag===t,()=>lib.tag=lib.tag===t?'':t))):'',
    scope.length?h('div',{class:'row',style:'margin-top:8px'},h('select',{class:'grow','aria-label':'Sort',onchange:e=>{lib.sort=e.target.value;draw()}},[['added','Recently added'],['opened','Recently opened'],['title','Title A–Z'],['year','Newest published'],['cites','Most cited']].map(([k,n])=>h('option',{value:k,selected:lib.sort===k},n))),
      h('button',{class:'btn',onclick:()=>{lib.sel=sel?null:new Set();render()}},sel?'Cancel':'Select')):'',
    box,
    folder&&!isRead&&!sel?h('div',{class:'row',style:'margin-top:20px'},
      h('button',{class:'btn grow',onclick:async()=>{const n=prompt('Rename folder',folder)?.trim();if(!n||n===folder)return;
        if(n.toLowerCase()==='read'||folders.some(f=>f!==folder&&f.toLowerCase()===n.toLowerCase()))return toast('That name is already used.');
        folders=folders.map(f=>f===folder?n:f);for(const p of all)if(p.folder===folder){p.folder=n;await save(p)}await saveFolders();history.replaceState(null,'','#f/'+encodeURIComponent(n));render()}},'Rename'),
      h('button',{class:'btn grow bad',onclick:async()=>{if(!confirm(`Delete the folder “${folder}”? The papers in it stay in your library.`))return;
        for(const p of all)if(p.folder===folder){p.folder='';await save(p)}folders=folders.filter(f=>f!==folder);await saveFolders();go('library')}},'Delete folder')):'');
  draw();
  if(sel){const n=[...sel].filter(i=>papers.has(i)).length,each=async fn=>{for(const i of sel){const p=papers.get(i);if(p)await fn(p)}lib.sel=null;render()};
    $('#selbar').replaceChildren(h('strong',{class:'grow'},n?`${n} selected`:'Tap papers to select'),
      h('button',{class:'btn pri',disabled:!n,onclick:()=>chooseFolder(null,f=>each(p=>{p.folder=f;return save(p)}).then(()=>toast(f?`Moved to ${f}`:'Removed from folder')))},'Move'),
      h('button',{class:'btn',disabled:!n,onclick:()=>each(p=>setRead(p,!isRead)).then(()=>toast(isRead?'Marked unread':'Moved to Read'))},isRead?'Mark unread':'Mark read'))}
}
let searchNo=0;
async function runSearch(more,src){
  const q=find.q.trim();if(!q&&!find.author&&!find.journal)return;
  const no=++searchNo;
  if(!more){Object.assign(find,{items:[],next:0,count:0,seen:0,page:0,src:src||'oa',phrase:false,more:false,msg:''})}
  find.state='busy';drawFind();
  try{await(find.src==='oa'?searchOA:searchPubmed)(q,()=>no!==searchNo);if(no!==searchNo)return;find.state='ok'}
  catch(e){console.error(e);if(no!==searchNo)return;find.state=!navigator.onLine?'off':find.src==='oa'?(e.limit?'limit':'err'):'pmerr'}
  drawFind();
}
const yr=v=>/^(1[5-9]|20)\d\d$/.test(v)?v:'';
async function searchOA(q,stale){
  const c=t=>t.replace(/[,|:]+/g,' ').replace(/\s+/g,' ').trim(),f=[];
  const doi=cleanDoi(q);if(/^10\.\d{4,9}\/\S+$/.test(doi)){const r=await lookup(doi);if(stale())return;find.items=r?[r]:[];find.count=find.items.length;find.more=false;return}
  if(c(q))f.push(`${find.where}.search:${c(q)}`);
  if(c(find.author))f.push('raw_author_name.search:'+c(find.author));
  if(find.journal.trim()){const ids=await journalIds(c(find.journal));if(stale())return;if(!ids.length){find.msg='No journal by that name. Check the spelling.';find.more=false;return}f.push('primary_location.source.id:'+ids.join('|'))}
  if(yr(find.from)||yr(find.to))f.push(`publication_year:${yr(find.from)}-${yr(find.to)}`);
  if(+find.cites>0)f.push('cited_by_count:>'+(Math.floor(+find.cites)-1));
  if(find.review)f.push('type:review');else if(find.peer)f.push('type:article|review');
  if(find.peer||+find.impact>0)f.push('primary_location.source.type:journal');
  if(find.free)f.push('open_access.is_oa:true');
  if(find.pubmed)f.push('has_pmid:true');
  /* OpenAlex can't filter papers by journal impact, so read further down the results and keep the ones that qualify */
  const min=+find.impact||0,size=min?100:25;let got=0;
  for(let k=0;k<(min?4:1)&&got<15;k++){
    const r=await oa('works',{filter:f.join(','),per_page:size,page:find.page+1,select:PICK,...(find.sort?{sort:find.sort}:{})});if(stale())return;
    const l=r?.results||[];try{await loadImpact(l)}catch(e){if(min)throw e}if(stale())return;
    find.page++;find.count=r?.meta?.count||0;find.seen+=l.length;
    const keep=l.map(fromOA).filter(x=>!min||(x.impact??-1)>=min);find.items.push(...keep);got+=keep.length;
    find.more=l.length===size&&find.page*size<Math.min(find.count,10000);if(!find.more)break}
}
async function searchPubmed(q,stale){
  const lim=[find.author&&`${find.author}[au]`,find.journal&&`"${find.journal}"[ta]`,(yr(find.from)||yr(find.to))&&`${yr(find.from)||1800}:${yr(find.to)||3000}[dp]`,find.free&&'free full text[sb]',find.review&&'review[pt]'].filter(Boolean);
  const run=t=>pubmed([t&&`(${t})`,...lim].filter(Boolean).join(' AND '),find.next,find.sort.startsWith('publication')?'pub_date':'relevance');
  let r;const first=!find.items.length;
  /* PubMed splits a phrase into loose words, so try the exact phrase first */
  if(first&&/^[\p{L}\p{N}' -]+$/u.test(q)&&/\s/.test(q)&&!/\b(AND|OR|NOT)\b/.test(q)){r=await run(`"${q}"[tiab]`);if(stale())return;find.phrase=r.count>=5;if(!find.phrase)r=null}
  r??=await run(find.phrase?`"${q}"[tiab]`:q);if(stale())return;
  find.items.push(...r.items);find.next=r.next;find.count=r.count;find.seen=find.items.length;find.more=r.next<r.count&&r.next<9000;
}
function resultCard(x,tag){const s=findSaved(x);
      const abs=h('div',{class:'abs',hidden:true,style:'padding:0 16px 14px'},x.abstract||'No abstract is available for this paper.');
      const b=h('button',{class:'btn'+(s?'':' pri'),onclick:async()=>{const have=findSaved(x);if(have)return go('p/'+have.id);await save(blank(x));b.textContent='Open';b.className='btn';toast('Saved to your library. Add the PDF to read it offline.')}},s?'Open':'Save');
      return h('li',{},h('button',{class:'item','aria-expanded':'false',onclick:e=>{abs.hidden=!abs.hidden;e.currentTarget.setAttribute('aria-expanded',String(!abs.hidden))}},h('span',{class:'grow'},tag&&h('span',{class:'m',style:'margin:0 0 4px'},tag),h('b',{},x.title),h('span',{class:'m'},meta(x)),stats(x)&&h('span',{class:'m'},stats(x)),(x.pmcid||x.pdfUrl)&&h('span',{class:'m on'},'Free PDF likely'),x.kind&&!['article','review'].includes(x.kind)&&h('span',{class:'m'},x.kind[0].toUpperCase()+x.kind.slice(1).replace(/-/g,' ')))),abs,h('div',{style:'padding:0 16px 14px'},b))}
function drawFind(){
  const box=$('#results');if(!box)return;const n=find.items.length,min=+find.impact||0;
  const pm=()=>h('button',{class:'btn full',style:'margin-top:10px',onclick:()=>runSearch(false,'pubmed')},'Search PubMed instead');
  box.replaceChildren(...[
    find.state==='ok'&&h('p',{class:'mute',style:'margin-top:14px'},find.msg||(find.src==='oa'&&min?`${n} match${n===1?'':'es'} in the top ${find.seen.toLocaleString()} of ${find.count.toLocaleString()} results`:find.count?`${find.count.toLocaleString()} results`:'No results. Try fewer words or looser filters.'),find.src==='pubmed'?' from PubMed. Citation and impact filters don’t apply here.':''),
    n&&h('ul',{class:'list'},find.items.map(x=>resultCard(x))),
    find.state==='busy'&&h('p',{class:'empty mute'},min&&find.src==='oa'?'Searching and checking journal impact…':'Searching…'),
    find.state==='err'&&h('div',{class:'note',style:'margin-top:14px'},'OpenAlex didn’t respond. Search again in a moment.',pm()),
    find.state==='limit'&&h('div',{class:'note',style:'margin-top:14px'},'You’ve reached today’s free search limit. It resets overnight. A free OpenAlex key in Settings raises it tenfold.',pm()),
    find.state==='pmerr'&&h('p',{class:'note',style:'margin-top:14px'},'PubMed didn’t respond. Wait a moment, then search again.'),
    find.state==='off'&&h('p',{class:'note',style:'margin-top:14px'},'You’re offline. Search needs a connection, but everything in your library still opens.'),
    find.state==='ok'&&find.more&&h('button',{class:'btn full',onclick:()=>runSearch(true)},min?'Check more results':'Show more')
  ].filter(Boolean));
}
/* ---------- following researchers ---------- */
let fol={authors:[],feed:[],checked:0},peopleQ='',people=null,checking=false;
const saveFol=async()=>{await tx('files','readwrite',t=>{t.objectStore('files').put(JSON.parse(JSON.stringify(fol)),'~following')});badge()};
const unseen=()=>fol.feed.filter(x=>!x.seen).length;
function badge(){const n=unseen(),b=$('#nbadge');b.textContent=n>99?'99+':n;b.hidden=!n;$('[data-go=following]').setAttribute('aria-label',n?`Following, ${n} new`:'Following')}
const scholarName=n=>'https://scholar.google.com/citations?view_op=search_authors&mauthors='+encodeURIComponent(n);
const worksOf=id=>oa('works',{filter:'authorships.author.id:'+id,sort:'publication_date:desc',per_page:50,select:PICK+',publication_date'});
async function follow(a){
  const r=await worksOf(a.id);if(!r)throw Error('missing');
  /* everything out today counts as already known, so only later work is announced */
  fol.authors.push({...a,known:r.results.map(x=>x.id),since:Date.now()});fol.authors.sort((x,y)=>x.name.localeCompare(y.name));await saveFol();
}
async function checkNew(manual){
  if(checking||!fol.authors.length||!navigator.onLine||(!manual&&Date.now()-fol.checked<6*3600e3))return;
  checking=true;if(manual)drawFollowing();let found=0,failed=0;
  const year=new Date(Date.now()-365*864e5).toISOString().slice(0,10);
  for(const a of[...fol.authors]){
    try{const l=(await worksOf(a.id))?.results||[],fresh=l.filter(x=>!a.known.includes(x.id)&&(x.publication_date||'')>=year);
      if(fresh.length)await loadImpact(fresh).catch(()=>{});
      if(!fol.authors.includes(a))continue;
      for(const x of fresh){const old=fol.feed.find(f=>f.oa===x.id);if(old){if(!old.who.includes(a.name))old.who.push(a.name)}else{fol.feed.push({...fromOA(x),oa:x.id,date:x.publication_date||'',who:[a.name],found:Date.now(),seen:false});found++}}
      a.known=[...new Set([...l.map(x=>x.id),...a.known])].slice(0,400);
    }catch(e){console.error(e);failed++;if(e.limit)break}
  }
  if(!failed)fol.checked=Date.now();
  fol.feed.sort((x,y)=>y.found-x.found||y.date.localeCompare(x.date));fol.feed=fol.feed.slice(0,100);await saveFol();checking=false;
  const at=location.hash==='#following';
  if(found&&!at)toast(`${found} new paper${found===1?'':'s'} from researchers you follow`,9000,['View',()=>go('following')]);
  else if(manual)toast(failed?'Some researchers couldn’t be checked. Try again later.':found?`${found} new paper${found===1?'':'s'}`:'No new papers since the last check');
  if(at)drawFollowing();
}
async function findPeople(){
  const q=peopleQ.trim();if(!q)return;people='busy';drawFollowing();
  try{const r=await oa('authors',{search:q,per_page:8,select:'id,display_name,works_count,cited_by_count,last_known_institutions,topics'});
    people=(r?.results||[]).filter(a=>a.display_name.length<80).map(a=>({id:a.id.split('/').pop(),name:a.display_name,inst:a.last_known_institutions?.[0]?.display_name||'',topic:a.topics?.[0]?.display_name||'',works:a.works_count,cites:a.cited_by_count}))}
  catch(e){people=!navigator.onLine?'off':e.limit?'limit':'err'}
  drawFollowing();
}
function drawFollowing(){
  const box=$('#follow');if(!box)return;const has=id=>fol.authors.some(a=>a.id===id);
  const msg={busy:'Searching…',off:'You’re offline. Connect to find researchers.',err:'OpenAlex didn’t respond. Try again in a moment.',limit:'You’ve reached today’s free search limit. It resets overnight.'};
  box.replaceChildren(...[
    typeof people==='string'&&h('p',{class:'mute',style:'margin-top:14px'},msg[people]),
    Array.isArray(people)&&[h('div',{class:'row',style:'margin-top:14px'},h('p',{class:'mute grow',style:'margin:0'},people.length?'Check the university and topic, since names repeat.':'No researcher found by that name.'),h('button',{class:'btn',onclick:()=>{people=null;peopleQ='';following()}},'Close')),
      people.length&&h('ul',{class:'list'},people.map(a=>h('li',{class:'person'},h('span',{class:'grow'},h('b',{},a.name),h('span',{class:'m'},[a.inst,a.topic].filter(Boolean).join(' · ')),h('span',{class:'m'},`${a.works.toLocaleString()} works · Cited by ${a.cites.toLocaleString()}`)),
        h('button',{class:'btn'+(has(a.id)?'':' pri'),disabled:has(a.id),onclick:async e=>{const b=e.currentTarget;b.disabled=true;b.textContent='Adding…';try{await follow({id:a.id,name:a.name,inst:a.inst});toast(`Following ${a.name}`)}catch{toast('Couldn’t follow right now. Try again.')}drawFollowing()}},has(a.id)?'Following':'Follow'))))],
    fol.authors.length&&[h('div',{class:'row'},h('h2',{class:'grow'},'New papers'),h('button',{class:'btn',disabled:checking,onclick:()=>checkNew(true)},checking?'Checking…':'Check now')),
      fol.feed.length?h('ul',{class:'list'},fol.feed.map(x=>resultCard(x,h('span',{},!x.seen&&h('span',{class:'newtag'},'New'),x.who.join(', '))))):h('p',{class:'mute'},'Nothing new yet. Papers published from now on will show up here.'),
      fol.feed.length&&h('button',{class:'btn full',onclick:async()=>{fol.feed=[];await saveFol();drawFollowing()}},'Clear this list'),
      h('p',{class:'mute',style:'margin-top:10px'},fol.checked?'Last checked '+new Date(fol.checked).toLocaleString([],{dateStyle:'medium',timeStyle:'short'}):'Quil checks whenever you open it online.'),
      h('h2',{},'Researchers you follow'),
      h('ul',{class:'list'},fol.authors.map(a=>h('li',{class:'person'},h('span',{class:'grow'},h('b',{},a.name),h('span',{class:'m'},a.inst),h('a',{class:'glink',href:scholarName(a.name),target:'_blank',rel:'noopener'},'Get Google Scholar emails ↗')),
        h('button',{class:'btn',onclick:async()=>{if(!confirm(`Stop following ${a.name}?`))return;fol.authors=fol.authors.filter(x=>x!==a);await saveFol();drawFollowing()}},'Unfollow')))),
      h('p',{class:'mute'},'Quil can only check while it’s open. For alerts when it’s closed, open the researcher’s Google Scholar profile, tap Follow and choose new articles. Google then emails you.')],
    !fol.authors.length&&!people&&h('div',{class:'empty'},h('p',{},h('strong',{},'Follow researchers to see their new papers here.')),h('p',{class:'mute'},'Search for a name above. Quil checks each time you open it online.'))
  ].flat(9).filter(Boolean));
}
function following(){
  show(h('h1',{},'Following'),installNote(),h('form',{class:'row',onsubmit:e=>{e.preventDefault();document.activeElement?.blur?.();findPeople()}},
    h('input',{type:'search',placeholder:'Researcher’s name','aria-label':'Find a researcher',value:peopleQ,enterkeyhint:'search',autocapitalize:'words',autocorrect:'off',oninput:e=>peopleQ=e.target.value}),h('button',{class:'btn pri'},'Search')),h('div',{id:'follow'}));
  drawFollowing();
}
/* papers stop being "new" once you leave the Following screen */
async function sawFeed(){if(unseen()){fol.feed.forEach(x=>x.seen=true);await saveFol()}}
const active=()=>['from','to','cites','impact','peer','review','free','pubmed','author','journal'].filter(k=>find[k]).length+(find.where!==FILTERS.where);
function finder(){
  const scholar=()=>{const u=new URLSearchParams({q:[find.q,find.author&&`author:"${find.author}"`,find.journal&&`source:"${find.journal}"`].filter(Boolean).join(' ')});if(yr(find.from))u.set('as_ylo',find.from);if(yr(find.to))u.set('as_yhi',find.to);return'https://scholar.google.com/scholar?'+u};
  const num=(k,label,ph,max)=>h('div',{class:'grow'},h('label',{for:'x_'+k},label),h('input',{id:'x_'+k,inputmode:k==='impact'?'decimal':'numeric',maxlength:max,placeholder:ph,value:find[k],oninput:e=>{find[k]=e.target.value.replace(',','.').replace(/[^\d.]/g,'');count()}}));
  const txt=(k,label,ph)=>[h('label',{for:'x_'+k},label),h('input',{id:'x_'+k,placeholder:ph,value:find[k],oninput:e=>{find[k]=e.target.value;count()}})];
  const box=(k,label,sub)=>{const c=h('input',{type:'checkbox',id:'x_'+k,onchange:e=>{find[k]=e.target.checked;count()}});c.checked=find[k];return h('label',{class:'check',for:'x_'+k},c,h('span',{},label,sub&&h('span',{class:'mute',style:'display:block;font-weight:400'},sub)))};
  const sel=(k,label,o)=>[h('label',{for:'x_'+k},label),h('select',{id:'x_'+k,onchange:e=>{find[k]=e.target.value;count()}},o.map(([v,n])=>h('option',{value:v,selected:find[k]===v},n)))];
  const fb=h('button',{class:'chip',type:'button','aria-expanded':String(find.open),onclick:()=>{find.open=!find.open;panel.hidden=!find.open;fb.setAttribute('aria-expanded',String(find.open))}});
  const count=()=>{const n=active();fb.textContent=n?`Filters (${n})`:'Filters';fb.setAttribute('aria-pressed',String(n>0))};
  const submit=()=>{document.activeElement?.blur?.();find.open=false;panel.hidden=true;fb.setAttribute('aria-expanded','false');runSearch()};
  const panel=h('div',{class:'card',hidden:!find.open},
    box('peer','Peer-reviewed journals only','Leaves out preprints, theses, books and reports'),box('review','Review articles only'),box('free','Free full text'),box('pubmed','Listed in PubMed'),
    h('div',{class:'row'},num('from','From year','2015',4),num('to','To year',String(new Date().getFullYear()),4)),
    h('div',{class:'row'},num('cites','Min. citations','50',6),num('impact','Min. journal impact','3',5)),
    h('p',{class:'mute',style:'margin:6px 0 0'},'Impact is OpenAlex’s average citations per paper over two years. It’s close to the official Journal Impact Factor but not the same number.'),
    txt('author','Author','Resick'),txt('journal','Journal','Journal of Traumatic Stress'),
    sel('where','Search in',[['title_and_abstract','Title and abstract'],['display_name','Title only'],['default','Full text where available']]),
    sel('sort','Sort by',[['','Best match'],['cited_by_count:desc','Most cited'],['publication_date:desc','Newest']]),
    h('div',{class:'row',style:'margin-top:18px'},h('button',{class:'btn grow',type:'button',onclick:()=>{Object.assign(find,FILTERS,{sort:''});finder()}},'Clear'),h('button',{class:'btn pri grow'},'Search')));
  count();
  show(h('h1',{},'Find'),installNote(),
    h('form',{onsubmit:e=>{e.preventDefault();submit()}},h('div',{class:'row'},
      h('input',{type:'search',placeholder:'Topic, title or DOI','aria-label':'Search for papers',value:find.q,enterkeyhint:'search',autocapitalize:'off',oninput:e=>find.q=e.target.value}),h('button',{class:'btn pri'},'Search')),
    h('div',{class:'chips'},fb,h('a',{class:'chip lnk',target:'_blank',rel:'noopener',href:scholar(),onclick:e=>{e.currentTarget.href=scholar()}},'Google Scholar ↗')),panel),
    h('div',{id:'results'}));
  drawFind();
}
function link(label,href,pri){return h('a',{class:'btn full'+(pri?' pri':''),href,target:'_blank',rel:'noopener'},label)}
const sorted=p=>[...p.marks].sort((a,b)=>a.page-b.page||a.rects[0][1]-b.rects[0][1]);
let jump=null;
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
    stats(p)&&h('p',{class:'mute'},stats(p)),
    p.hasPdf?h('div',{class:'card'},h('button',{class:'btn pri full',onclick:()=>go('r/'+id)},p.pos>0.01?`Continue on page ${p.page}`:'Read PDF'),
        h('p',{class:'mute',style:'margin:10px 0'},h('span',{class:'on'},'On this phone'),` · ${p.pages||'?'} pages · ${mb(p.size||0)}`),
        h('div',{class:'row'},share,h('button',{class:'btn grow',onclick:()=>pickPdf(p)},'Replace PDF')))
      :h('div',{class:'card'},h('strong',{},'Get the PDF for offline reading'),
        h('p',{class:'mute',style:'margin:6px 0 12px'},'1. Open the paper and save its PDF to Files (Share, then Save to Files).'),
        h('div',{style:'display:grid;gap:8px'},
          (p.pmcid||p.pdfUrl)&&link('Open free PDF',p.pmcid?`https://pmc.ncbi.nlm.nih.gov/articles/${p.pmcid}/pdf/`:p.pdfUrl),
          page&&link('Open through FSU',FSU+encodeURIComponent(page)),
          page&&link('Open publisher page',page),
          link('Look it up in Google Scholar','https://scholar.google.com/scholar?q='+encodeURIComponent(p.doi||p.title))),
        h('p',{class:'mute',style:'margin:14px 0 8px'},'2. Come back here and add it.'),
        h('button',{class:'btn pri full',onclick:()=>pickPdf(p)},'Add the PDF')),
    h('label',{for:'fo'},'Folder'),h('button',{id:'fo',class:'btn full',style:'justify-content:flex-start;font-weight:400',onclick:()=>chooseFolder(p.folder,async f=>{p.folder=f;await save(p);render()})},p.folder||'None'),
    h('label',{for:'st'},'Status'),h('select',{id:'st',onchange:e=>{if(e.target.value==='done')setRead(p,true);else{p.status=e.target.value;save(p)}}},Object.entries(STATUS).map(([k,n])=>h('option',{value:k,selected:p.status===k},n))),
    h('label',{for:'tg'},'Tags or projects, separated by commas'),h('input',{id:'tg',value:p.tags.join(', '),placeholder:'F31, inertia manuscript',autocapitalize:'off',oninput:e=>{p.tags=[...new Set(e.target.value.split(',').map(s=>s.trim()).filter(Boolean))];saveSoon()}}),
    h('label',{for:'no'},'Notes'),h('textarea',{id:'no',value:p.notes,oninput:e=>{p.notes=e.target.value;saveSoon()}}),
    p.marks.length?[h('h2',{},'Highlights and comments'),h('ul',{class:'list'},sorted(p).map(m=>h('li',{},h('button',{class:'item',onclick:()=>{if(p.hasPdf){jump=m.id;go('r/'+id)}}},h('span',{class:'dot',style:`background:${COLORS[m.color]}`}),h('span',{class:'grow'},h('span',{class:'q'},m.text||(m.kind==='note'?'Comment':'Marked area')),m.note&&h('span',{class:'m',style:'color:var(--ink)'},m.note),h('span',{class:'m'},'Page '+m.page)))))),
      h('button',{class:'btn full',onclick:async()=>{const t=`${p.title}\n${meta(p)}\n\n`+sorted(p).map(m=>`p. ${m.page}: ${m.text?`“${m.text}”`:m.kind==='note'?'':'[marked area]'}${m.note?(m.text?'\n   ':'')+m.note:''}`).join('\n\n');try{await navigator.clipboard.writeText(t);toast('Copied')}catch{toast('Couldn’t copy. Try again.')}}},'Copy all highlights')]:'',
    p.abstract?[h('h2',{},'Abstract'),h('div',{class:'abs'},p.abstract)]:'',
    h('h2',{},'More'),h('div',{style:'display:grid;gap:8px'},
      h('button',{class:'btn full',onclick:()=>go('e/'+id)},'Edit details'),
      p.doi&&h('button',{class:'btn full',onclick:async e=>{const b=e.currentTarget;b.disabled=true;b.textContent='Looking up…';
        try{const r=await lookup(p.doi);if(r){Object.assign(p,r);await save(p);toast('Details and citation count updated')}else toast('No record found for this DOI. You can edit the details by hand.')}
        catch{toast(navigator.onLine?'The lookup didn’t respond. Try again in a moment.':'You’re offline. Try again when you’re connected.')}render()}},'Update details and citations'),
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
    h('div',{class:'card'},h('strong',{},'Backup'),h('p',{class:'mute',style:'margin:6px 0 12px'},'Your papers are only on this phone. Deleting the app deletes them. A backup is one .zip with every PDF, your folders, highlights, notes and followed researchers.'),bk),
    h('div',{class:'card'},h('strong',{},'Summaries with Claude'),h('p',{class:'mute',style:'margin:6px 0 0'},'Open a paper, tap Share PDF and choose Claude. Paste the summary into that paper’s notes to keep it offline. Shared PDFs don’t include your highlights.')),
    h('div',{class:'card'},h('strong',{},'Search limit'),h('p',{class:'mute',style:'margin:6px 0 0'},'Find uses OpenAlex, which allows about 100 free searches a day. If you run out, get a free key at ',h('a',{href:'https://openalex.org/settings/api',target:'_blank',rel:'noopener',style:'color:var(--accent)'},'openalex.org'),' and paste it here. It stays on this phone.'),h('label',{for:'oak'},'OpenAlex key (optional)'),h('input',{id:'oak',autocomplete:'off',autocapitalize:'off',spellcheck:'false',value:localStorage.oaKey||'',onchange:e=>{const v=e.target.value.trim();if(v)localStorage.oaKey=v;else localStorage.removeItem('oaKey');toast(v?'Key saved':'Key removed')}})),
    h('p',{class:'mute',style:'text-align:center;margin-top:18px'},'Quil '+VERSION));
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
  add('library.json',enc.encode(JSON.stringify({app:'quil',version:2,folders,following:fol,papers:all},null,1)));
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
  for(const a of data.following?.authors||[])if(!fol.authors.some(x=>x.id===a.id))fol.authors.push(a);
  for(const x of data.following?.feed||[])if(!fol.feed.some(y=>y.oa===x.oa))fol.feed.push(x);
  await saveFol();
  folders.push(...(data.folders||[]));await saveFolders();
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
  R.hidden=false;R.classList.remove('clean');R.classList.toggle('night',localStorage.night==='1');$('#sheet').hidden=$('#msheet').hidden=true;setTool('');
  $('#rtitle').textContent=p.title;$('#rpage').textContent='';$('#rmsg').textContent='Opening…';P.replaceChildren();document.body.style.overflow='hidden';
  try{
    const buf=await getFile(id);if(!buf)throw Error('missing');
    const doc=await openPdf(buf);if(rd!==me){doc.destroy();return}
    me.doc=doc;const v1=(await doc.getPage(1)).getViewport({scale:1});
    const small=doc.numPages<=100;
    const vs=await Promise.all(Array.from({length:doc.numPages},async(_,i)=>small?(await doc.getPage(i+1)).getViewport({scale:1}):v1));
    if(rd!==me)return;
    me.io=new IntersectionObserver(es=>{for(const e of es){const g=e.target._g;g.vis=e.isIntersecting;g.vis?paint(me,g):drop(g)}},{root:S,rootMargin:'70% 0px'});
    me.pages=vs.map((v,i)=>{const mk=h('div',{class:'mk'}),el=h('div',{class:'pg','aria-label':'Page '+(i+1)},mk);const g=el._g={el,mk,n:i+1,ar:v.height/v.width};P.append(el);return g});
    me.pages.forEach(drawMarks);
    layout();$('#rmsg').textContent='';
    S.scrollTop=(p.pos||0)*P.offsetHeight;
    const m=jump&&p.marks.find(m=>m.id===jump),mg=m&&me.pages[m.page-1];jump=null;if(mg)S.scrollTop=mg.el.offsetTop+m.rects[0][1]*mg.el.offsetHeight-S.clientHeight*.25;
    me.pages.forEach(g=>me.io.observe(g.el));
    p.pages=doc.numPages;p.opened=Date.now();if(p.status==='todo')p.status='reading';await save(p);where();
  }catch(e){console.error(e);if(rd===me)$('#rmsg').textContent='This PDF couldn’t be opened. Go back and add it again.'}
}
function layout(){const w=S.clientWidth*rd.z;P.style.width=w+'px';for(const g of rd.pages){g.el.style.height=w*g.ar+'px';g.el.style.marginBottom=w*.02+'px'}}
function drop(g){g.task?.cancel();g.task=null;g.w=0;const c=g.cv;g.cv=null;if(c){c.width=c.height=0;c.remove()}}
async function paint(me,g){
  const w=Math.round(P.offsetWidth);if(g.w===w)return;g.w=w;g.task?.cancel();
  try{const pg=await me.doc.getPage(g.n);if(rd!==me||!g.vis||g.w!==w)return;
    const b=pg.getViewport({scale:1});let s=w/b.width*Math.min(devicePixelRatio||1,3);
    s=Math.min(s,Math.sqrt(7e6/(b.width*b.height)));
    const vp=pg.getViewport({scale:s}),c=document.createElement('canvas');c.width=Math.floor(vp.width);c.height=Math.floor(vp.height);
    const t=g.task=pg.render({canvasContext:c.getContext('2d',{alpha:false}),viewport:vp});await t.promise;
    if(rd!==me||!g.vis||g.w!==w){c.width=c.height=0;return}
    const old=g.cv;g.cv=c;g.el.prepend(c);if(old){old.width=old.height=0;old.remove()}
    if(tool)textOf(me,g);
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
  if(e.touches.length===2&&rd?.pages.length){e.preventDefault();clearTimeout(tapT);tap=null;const m=mid(e.touches),pad=parseFloat(getComputedStyle(S).paddingTop);drag=null;clearPreview();pin={...m,k:1,mx:m.x,my:m.y};P.style.transformOrigin=`${S.scrollLeft+m.x}px ${S.scrollTop+m.y-pad}px`}
},{passive:false});
S.addEventListener('touchmove',e=>{if(pin&&e.touches.length===2){e.preventDefault();const m=mid(e.touches);pin.k=Math.max(1/rd.z*.8,Math.min(4/rd.z,m.d/pin.d));pin.mx=m.x;pin.my=m.y;P.style.transform=`translate(${m.x-pin.x}px,${m.y-pin.y}px) scale(${pin.k})`}},{passive:false});
const endPin=e=>{if(pin&&e.touches.length<2){const q=pin;pin=null;zoom(rd.z*q.k,q.x,q.y);S.scrollLeft-=q.mx-q.x;S.scrollTop-=q.my-q.y}};
S.addEventListener('touchend',endPin);S.addEventListener('touchcancel',endPin);
document.addEventListener('gesturestart',e=>{if(!R.hidden)e.preventDefault()});
S.addEventListener('click',e=>{const now=Date.now();if(!rd?.pages.length)return;
  const hit=e.target.closest('[data-m]');if(hit){clearTimeout(tapT);tap=null;return openMark(hit.dataset.m)}
  if(tool==='note')return addNote(e);if(tool)return;
  if(tap&&now-tap<300){clearTimeout(tapT);tap=null;zoom(rd.z>1.3?1:2,e.clientX,e.clientY)}
  else{tap=now;tapT=setTimeout(()=>{tap=null;R.classList.toggle('clean')},300)}});
/* ---------- highlights and comments ---------- */
let tool='',color=localStorage.hlColor in COLORS?localStorage.hlColor:'yellow',drag=null,editing=null,added=[];
function setTool(t){tool=t;R.classList.toggle('ann',!!t);R.classList.remove('clean');S.style.touchAction=t==='hl'?'none':'';drag=null;
  $('#thl').setAttribute('aria-pressed',String(t==='hl'));$('#tnote').setAttribute('aria-pressed',String(t==='note'));
  document.querySelectorAll('#cols button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.c===color)));$('#aundo').disabled=!added.length;
  if(t&&rd)rd.pages.forEach(g=>g.vis&&textOf(rd,g))}
function drawMarks(g){
  g.mk.replaceChildren(...rd.p.marks.filter(m=>m.page===g.n).flatMap(m=>m.kind==='note'
    ?[h('button',{class:'pinm','data-m':m.id,'aria-label':'Comment: '+m.note,style:`left:${m.rects[0][0]*100}%;top:${m.rects[0][1]*100}%;background:${COLORS[m.color]}`},'✎')]
    :m.rects.map((q,i)=>h('div',{class:'hl'+(m.note&&i===0?' has':''),'data-m':m.id,style:box4(q)+`background:${COLORS[m.color]}`}))))}
const box4=q=>`left:${q[0]*100}%;top:${q[1]*100}%;width:${q[2]*100}%;height:${q[3]*100}%;`;
/* where every word sits on the page, as fractions of the page, so marks hold at any zoom */
const ruler=document.createElement('canvas').getContext('2d');
function textOf(me,g){return g.words||(g.wp??=(async()=>{
  const pg=await me.doc.getPage(g.n),v=pg.getViewport({scale:1}),tc=await pg.getTextContent(),out=[];
  for(const it of tc.items){if(!it.str?.trim())continue;
    const t=pdfjs.Util.transform(v.transform,it.transform),fh=Math.hypot(t[2],t[3]);if(Math.abs(Math.atan2(t[1],t[0]))>.1||!fh)continue;
    const st=tc.styles[it.fontName]||{},asc=st.ascent>0&&st.ascent<1.3?st.ascent:.8;
    ruler.font=`100px ${st.fontFamily||'sans-serif'}`;const full=ruler.measureText(it.str).width||1,at=n=>ruler.measureText(it.str.slice(0,n)).width/full*it.width;
    for(const m of it.str.matchAll(/\S+/g)){const a=at(m.index),b=at(m.index+m[0].length);
      out.push({t:m[0],x:(t[4]+a)/v.width,y:(t[5]-fh*asc)/v.height,w:(b-a)/v.width,h:fh*1.12/v.height,lead:m.index>0,tail:/\s$/.test(it.str)&&m.index+m[0].length===it.str.trimEnd().length})}}
  return g.words=out})().catch(e=>{console.error(e);return g.words=[]}))}
const sameLine=(a,b)=>Math.abs(a.y+a.h/2-b.y-b.h/2)<Math.max(a.h,b.h)*.5&&b.x>=a.x-.002;
function nearest(g,x,y){let k=-1,d=1e9;const W=g.el.offsetWidth,Hh=g.el.offsetHeight;
  g.words.forEach((w,i)=>{const dx=Math.max(w.x-x,0,x-w.x-w.w)*W,dy=Math.max(w.y-y,0,y-w.y-w.h)*Hh,e=dx+dy*3;if(e<d){d=e;k=i}});return{k,d}}
function between(g,a,b){
  const l=g.words.slice(Math.min(a,b),Math.max(a,b)+1),rects=[];let text='',prev;
  for(const w of l){
    const same=prev&&sameLine(prev,w),gap=prev?w.x-prev.x-prev.w:0;
    if(same&&gap<.06){const q=rects.at(-1),bot=Math.max(q[1]+q[3],w.y+w.h);q[2]=Math.max(q[0]+q[2],w.x+w.w)-q[0];q[1]=Math.min(q[1],w.y);q[3]=bot-q[1]}else rects.push([w.x,w.y,w.w,w.h]);
    if(prev){if(!same&&/[a-z]-$/.test(text)&&/^[a-z]/.test(w.t))text=text.slice(0,-1);else if(!(same&&!w.lead&&!prev.tail&&gap*g.el.offsetWidth<w.h*g.el.offsetHeight*.12))text+=' '}
    text+=w.t;prev=w}
  return{rects,text}}
const spot=(g,t)=>{const b=g.el.getBoundingClientRect(),c=v=>Math.max(0,Math.min(1,v));return[c((t.clientX-b.left)/b.width),c((t.clientY-b.top)/b.height)]};
const clearPreview=()=>document.querySelectorAll('.pv').forEach(x=>x.remove());
function preview(){
  const d=drag;clearPreview();if(!d?.moved||!d.g.words)return null;
  if(!d.from){const n=d.g.words.length?nearest(d.g,...d.a):{k:-1,d:1e9};d.from=n.d<30?{k:n.k}:{box:true}}
  let m;if(d.from.box){const[x,y]=[Math.min(d.a[0],d.b[0]),Math.min(d.a[1],d.b[1])];m={rects:[[x,y,Math.abs(d.a[0]-d.b[0]),Math.abs(d.a[1]-d.b[1])]],text:''}}
  else m=between(d.g,d.from.k,nearest(d.g,...d.b).k);
  d.g.mk.append(...m.rects.map(q=>h('div',{class:'hl pv',style:box4(q)+`background:${COLORS[color]}`})));return m}
S.addEventListener('touchstart',e=>{if(tool!=='hl'||e.touches.length!==1||!rd?.pages.length)return;
  const t=e.touches[0],g=e.target.closest?.('.pg')?._g;if(!g)return;const a=spot(g,t);drag={g,a,b:a,x:t.clientX,y:t.clientY};
  const d=drag;Promise.resolve(textOf(rd,g)).then(()=>drag===d&&preview())},{passive:true});
S.addEventListener('touchmove',e=>{if(!drag||e.touches.length!==1)return;e.preventDefault();const t=e.touches[0];
  if(!drag.moved&&Math.hypot(t.clientX-drag.x,t.clientY-drag.y)<7)return;drag.moved=true;drag.b=spot(drag.g,t);preview()},{passive:false});
S.addEventListener('touchcancel',()=>{drag=null;clearPreview()});
S.addEventListener('touchend',async e=>{const d=drag;if(!d)return;if(!d.moved){drag=null;return}e.preventDefault();
  const me=rd;if(!d.g.words){await textOf(me,d.g);if(rd!==me||drag!==d)return}
  const m=preview();drag=null;clearPreview();if(!m||(d.from.box&&(m.rects[0][2]<.02||m.rects[0][3]<.008)))return;
  addMark({page:d.g.n,kind:'hl',...m})},{passive:false});
function addMark(m){const k={id:uid(),color,note:'',at:Date.now(),text:'',...m};rd.p.marks.push(k);added.push(k.id);$('#aundo').disabled=false;drawMarks(rd.pages[k.page-1]);save(rd.p);return k}
function dropMark(id){const m=rd.p.marks.find(m=>m.id===id);if(!m)return;rd.p.marks=rd.p.marks.filter(x=>x!==m);added=added.filter(x=>x!==id);$('#aundo').disabled=!added.length;drawMarks(rd.pages[m.page-1]);return save(rd.p)}
function addNote(e){const g=e.target.closest('.pg')?._g;if(!g)return;const[x,y]=spot(g,e);openMark(addMark({page:g.n,kind:'note',rects:[[x,y,0,0]]}).id,true)}
function openMark(id,focus){const m=rd.p.marks.find(m=>m.id===id);if(!m)return;editing=m;$('#toast').hidden=true;$('#mq').textContent=m.text;$('#mq').hidden=!m.text;$('#mnote').value=m.note;
  $('#mcols').replaceChildren(...swatches(m.color,c=>{m.color=c;drawMarks(rd.pages[m.page-1]);save(rd.p);openMark(id)}));$('#msheet').hidden=false;if(focus)$('#mnote').focus()}
function closeMark(){const m=editing;if(!m)return;editing=null;$('#msheet').hidden=true;m.note=$('#mnote').value.trim();if(m.kind==='note'&&!m.note)return dropMark(m.id);drawMarks(rd.pages[m.page-1]);return save(rd.p)}
const swatches=(cur,fn)=>Object.entries(COLORS).map(([c,v])=>h('button',{'data-c':c,'aria-label':c,'aria-pressed':String(c===cur),onclick:()=>fn(c)},h('i',{style:'background:'+v})));
$('#cols').append(...swatches(color,c=>{color=localStorage.hlColor=c;setTool(tool)}));
$('#rmark').onclick=()=>{if(!rd?.pages.length)return;added=[];setTool('hl');if(!localStorage.hlTip){localStorage.hlTip='1';toast('Drag across text to highlight it. Use two fingers to scroll or zoom.',6000)}};
$('#thl').onclick=()=>setTool('hl');$('#tnote').onclick=()=>{setTool('note');toast('Tap the page where you want a comment.',2500)};
$('#aundo').onclick=()=>added.length&&dropMark(added.at(-1));$('#adone').onclick=()=>setTool('');
$('#mnote').oninput=e=>{if(editing){editing.note=e.target.value;clearTimeout(st);st=setTimeout(keep,350)}};
$('#mdone').onclick=closeMark;$('#mdel').onclick=()=>{const m=editing;editing=null;$('#msheet').hidden=true;if(m)dropMark(m.id)};
$('#rin').onclick=()=>zoom(rd.z*1.35);$('#rout').onclick=()=>zoom(rd.z/1.35);
$('#rnight').onclick=()=>{localStorage.night=R.classList.toggle('night')?'1':'0'};
$('#rpage').onclick=()=>{if(!rd?.pages.length)return;const n=parseInt(prompt(`Go to page (1–${rd.pages.length})`,rd.n),10);const g=rd.pages[n-1];if(g)S.scrollTop=g.el.offsetTop+P.offsetTop-parseFloat(getComputedStyle(S).paddingTop)};
$('#rclose').onclick=()=>history.length>1?history.back():go('library');
$('#rnotes').onclick=()=>{if(!rd)return;$('#snotes').value=rd.p.notes;$('#sheet').hidden=false};
$('#snotes').oninput=e=>{if(rd){rd.p.notes=e.target.value;clearTimeout(st);st=setTimeout(keep,350)}};
$('#spage').onclick=()=>{const t=$('#snotes');t.value=(t.value.trimEnd()+`\np. ${rd.n}: `).trimStart();rd.p.notes=t.value;keep();t.focus()};
$('#sdone').onclick=()=>{keep();$('#sheet').hidden=true};
async function closeReader(){if(!rd)return;if(editing)closeMark();setTool('');clearTimeout(st);const me=rd;const k=keep();rd=null;me.io?.disconnect();me.pages.forEach(drop);P.replaceChildren();me.doc?.destroy();R.hidden=true;document.body.style.overflow='';await k}
addEventListener('pagehide',()=>keep());document.addEventListener('visibilitychange',()=>{if(document.hidden)keep()});
let rw=innerWidth;addEventListener('resize',()=>{if(rd?.pages.length&&innerWidth!==rw){const f=S.scrollTop/P.offsetHeight;layout();S.scrollTop=f*P.offsetHeight;rd.pages.forEach(g=>g.vis&&paint(rd,g))}rw=innerWidth});

/* ---------- routing ---------- */
let cur='';
function render(){
  const[r,id]=(location.hash.slice(1)||'library').split('/');const full=location.hash;
  if(cur!==full){scrollMem[cur]=scrollY;if(cur==='#following')sawFeed()}
  if(r==='r'){cur=full;return void openReader(id)}
  closeReader();$('#selbar').replaceChildren();document.body.classList.toggle('selecting',!!lib.sel&&(r==='library'||r==='f'));
  if(lib.sel&&r!=='library'&&r!=='f')lib.sel=null;
  const same=cur===full,y=same?scrollY:(['library','find','f','following'].includes(r)?scrollMem[full]||0:0);cur=full;
  ({library:()=>library(),f:()=>library(decodeURIComponent(id||'')),find:finder,following,settings,p:()=>detail(id),e:()=>edit(id)}[r]||(()=>library()))();
  document.querySelectorAll('nav button').forEach(b=>b.dataset.go===(['p','e','f'].includes(r)?'library':r)?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current'));
  scrollTo(0,y);
}
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>go(b.dataset.go));
addEventListener('hashchange',render);
if(navigator.serviceWorker?.controller)navigator.serviceWorker.addEventListener('controllerchange',()=>toast('Quil has been updated.',15000,['Reload',()=>location.reload()]));
if('serviceWorker'in navigator)navigator.serviceWorker.register('sw.js').then(()=>navigator.serviceWorker.ready).then(()=>setTimeout(()=>location.hash==='#settings'&&render(),800)).catch(console.error);
try{for(const p of await tx('papers','readonly',t=>t.objectStore('papers').getAll()))papers.set(p.id,{...blank({}),...p});
  folders=await getFile('~folders')||[];fol={...fol,...(await getFile('~following')||{})};badge();
  if(!location.hash)history.replaceState(null,'','#library');render();checkNew();document.addEventListener('visibilitychange',()=>document.hidden||checkNew());addEventListener('online',()=>checkNew())}
catch(e){console.error(e);show(h('h1',{},'Quil'),h('p',{class:'note'},'Storage is unavailable. Turn off Private Browsing, then reopen the app.'))}
