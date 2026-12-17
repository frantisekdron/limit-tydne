'use strict';
const $=id=>document.getElementById(id);
const primary='https://api.github.com/repos/frantisekdron/limit-tydne/contents/stav.bin?ref=stav';
const fallback='https://raw.githubusercontent.com/frantisekdron/limit-tydne/stav/stav.bin';
const names={franta:'Franta',michal:'Michal',cloud:'Cloud',both:'Oba Macy',rest:'Bez rozpisu'};
const DAY=86400, WEEK=7*DAY, PAGE=25;
let data,active,secret='',order='value',sign=-1,offset=0,expanded=new Set(),busy=false,toastTimer;
const clock=()=>Math.floor(Date.now()/1000);
const nf=new Intl.NumberFormat('cs-CZ',{maximumFractionDigits:1});
const format=(t,options)=>new Intl.DateTimeFormat('cs-CZ',{...options,timeZone:'Europe/Prague'}).format(new Date(t*1000));
const hm=t=>format(t,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const day=t=>format(t,{day:'numeric',month:'numeric'});
const when=(t,base)=>day(t)===day(base)?hm(t):day(t)+' '+hm(t);
const period=end=>{
  const a=end-WEEK;
  if(format(a,{month:'numeric'})===format(end,{month:'numeric'}))return format(a,{day:'numeric'}).replace(/\D/g,'')+'. – '+format(end,{day:'numeric',month:'long'});
  return day(a)+' – '+day(end);
};
const pct=v=>v==null?'—':(v>0&&v<.05?'< 0,1':nf.format(v))+'\u00a0%';
const minus=u=>Math.max(0,100-u);
const count=n=>n===1?'1 relace':n<5&&n>0?n+' relace':n+' relací';
const fold=v=>(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('cs').trim();
function el(tag,cl,txt){
  const n=document.createElement(tag);if(cl)n.className=cl;
  if(txt!==undefined)n.textContent=txt;
  return n;
}
function icon(k,small=false){
  const s='http://www.w3.org/2000/svg',v=document.createElementNS(s,'svg'),u=document.createElementNS(s,'use');
  v.setAttribute('class','icon'+(small?' small':''));v.setAttribute('aria-hidden','true');u.setAttribute('href','#i-'+k);v.append(u);return v;
}
function toast(text){
  clearTimeout(toastTimer);$('toast').hidden=false;$('toast').textContent=text;
  toastTimer=setTimeout(()=>$('toast').hidden=true,3600);
}
function modal(title,paras){
  $('modalTitle').textContent=title;
  $('modalBody').replaceChildren(...paras.map(t=>el('p',null,t)));
  $('detail').showModal();
}
function explain(){
  modal('Jak se počítá spotřeba?',[
    'Velké číslo ukazuje využití týdenního limitu podle účtu ChatGPT. Limit je pro všechna zařízení společný. Časy jsou podle Prahy.',
    'U relací jde o odhad z celého týdenního limitu. Například 5 % znamená pět procent ze sta, i když účet zatím využil jen čtvrtinu.',
    'Odhad vychází z počtu nových, uložených a výstupních tokenů, modelu a rychlosti. Váhy porovnáváme s tím, kolik práce obvykle odpovídá posunu ukazatele o jeden procentní bod. Pomocné relace jsou v součtu hlavní relace jen jednou.',
    'U cloudu vidíme jen aktivitu zachycenou aplikací. Některé chaty limit vůbec nečerpají. Pomlčka znamená, že pro danou relaci nemáme dost údajů. Rozdíl mezi celkem a odhady zůstává bez rozpisu.',
    'Oba Macy předávají pouze údaje ke stejnému účtu. Hlavní Mac kontroluje změny každých pět minut, když je zapnutý. Tlačítko obnovení načte poslední uložený přehled.'
  ]);
  const a=el('a',null,'Jak OpenAI měří spotřebu');a.href='https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan';a.target='_blank';a.rel='noreferrer noopener';const p=el('p');p.append(a);$('modalBody').append(p);
}
function drawGauge(used){
  const lines=document.createDocumentFragment(),n=100;
  for(let i=0;i<n;i++){
    const t=(143+i*254/(n-1))*Math.PI/180;
    const line=document.createElementNS('http://www.w3.org/2000/svg','line');
    for(let j=0;j<2;j++){
      const radius=j===0?105:128;
      line.setAttribute('x'+(j+1),135+radius*Math.cos(t));
      line.setAttribute('y'+(j+1),112+radius*Math.sin(t)+21);
    }
    line.setAttribute('stroke',i<Math.round(used)?'#284ef1':'#e4eaf5');
    line.setAttribute('stroke-width','3.25');line.setAttribute('stroke-linecap','round');lines.append(line);
  }
  $('marks').setAttribute('viewBox','0 0 270 216');
  $('marks').replaceChildren(lines);
  $('gauge').setAttribute('aria-label','Vyčerpáno '+pct(used)+' týdenního limitu');
  $('percent').replaceChildren(document.createTextNode(nf.format(used)),el('span',null,'%'));
  $('left').textContent=pct(minus(used));
}
const belongs=(r,k)=>k==='all'||r.source===k||(r.source==='both'&&['franta','michal'].includes(k));
function sources(w){
  const root=$('breakdown');root.replaceChildren();
  for(const k of ['franta','michal','cloud','rest']){
    const list=w.rows.filter(r=>belongs(r,k)),values=[];
    for(const r of list){
      if(r.source==='both'){for(const c of r.children)if(c.source===k&&c.value!=null)values.push(c.value)}
      else if(r.value!=null)values.push(r.value);
    }
    let value=values.length?values.reduce((a,b)=>a+b,0):null,desc=count(list.length);
    let hint='Filtrovat relace';
    if(k==='michal'&&!w.michal){desc=w===data.weeks[0]?'Čeká na připojení':'Bez spojení';hint='Zobrazit stav připojení'}
    else if(k==='michal'&&w.at-w.michal>1800){desc='Stav '+when(w.michal,w.at)}
    else if(k==='cloud'&&!w.cloud&&!list.length)desc='Bez údajů';
    else if(k==='rest'){desc='Zbytek do '+pct(w.used);value=w.rest;hint='Jak se počítá odhad'}
    const b=el('button','source '+k);b.title=hint;b.dataset.source=k;
    const spot=el('span','symbol');spot.append(icon(k));
    b.append(spot,el('b',null,names[k]),el('span','summary',desc),el('span','num'+(value==null?' unknown':''),(value==null?'':'≈ ')+pct(value)));
    if(k==='rest')b.onclick=explain;
    else if(k==='michal'&&!w.michal)b.onclick=()=>modal('Michalův Mac',[
      'Za toto období zatím nepřišel samostatný výpis z Michalova Macu. Jeho čerpání ze stejného účtu je už zahrnuté v celkovém limitu.',
      'Po stažení aktualizace se při dalším spuštění relace v Claudu na Michalově Macu zobrazí nabídka připojení. Stačí zvolit „Zapnout“. Pak se doplní i dostupné relace ze společného účtu od začátku týdne.'
    ]);
    else b.onclick=()=>{$('filter').value=$('filter').value===k?'all':k;$('search').value='';offset=0;renderRows()};
    root.append(b);
  }
}
function item(r,peak,child=false){
  const canExpand=!child&&(r.children?.length>1||r.children?.some(c=>!c.main));
  const inner=!!canExpand&&expanded.has(r.id);
  const x=el(canExpand?'button':'div','grid line'+(child?' child':''));
  const name=el('span','label');
  if(canExpand){
    name.append(icon('next',true));
    x.setAttribute('aria-expanded',String(inner));x.title=inner?'Skrýt pomocné relace':'Zobrazit pomocné relace';
    x.onclick=()=>{
      if(inner)expanded.delete(r.id);else expanded.add(r.id);
      renderRows();
      [...$('records').querySelectorAll('button.line')].find(t=>t.dataset.item===r.id)?.focus({preventScroll:true});
    };
    x.dataset.item=r.id;
  }
  name.append(el('span',null,r.title));
  if(canExpand)name.append(el('span','group','+'+r.children.filter(c=>!c.main).length));
  const src=el('span','origin '+r.source);src.append(icon(r.source),names[r.source]||'—');
  const last=el('span','time',when(r.t,active.at));last.title=day(r.t)+' v '+hm(r.t);
  const share=el('span','share');
  if(r.value!=null){
    const meter=el('span','meter'),fill=el('i');
    fill.style.width=Math.max(0,Math.min(100,r.value/peak*100))+'%';meter.setAttribute('aria-hidden','true');meter.append(fill);
    share.append(meter);share.title='Odhad z týdenního limitu. Délka pruhu je vztažená k největší relaci.';
  }else share.title='Pro tuto relaci chybí údaje o spotřebě.';
  const txt=el('b',r.value==null?'unknown':'',pct(r.value));
  if(r.value==null)txt.setAttribute('aria-label','Spotřeba není známá');
  share.append(txt);x.append(name,src,last,share);
  return x;
}
function renderRows(){
  const q=fold($('search').value),f=$('filter').value;
  $('filterName').textContent=$('filter').selectedOptions[0].textContent;
  document.querySelectorAll('button.source:not(.rest)').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.source===f)));
  const records=active.rows.filter(r=>belongs(r,f)&&(!q||fold(r.title).includes(q)||r.children?.some(c=>!c.main&&fold(c.title).includes(q))));
  const largest=Math.max(.001,...active.rows.map(r=>r.value||0));
  const collator=new Intl.Collator('cs',{numeric:true});
  records.sort((a,b)=>{
    if(order==='value'&&(a.value==null)!==(b.value==null))return a.value==null?1:-1;
    const comparison=order==='title'?collator.compare(a.title,b.title):order==='source'?collator.compare(names[a.source],names[b.source]):a[order]-b[order];
    return comparison*sign||b.t-a.t;
  });
  document.querySelectorAll('[data-sort]').forEach(x=>{
    const yes=x.dataset.sort===order;x.classList.toggle('sorted',yes);x.classList.toggle('up',sign===1);
    x.querySelector('svg')?.remove();if(yes)x.append(icon('sort'));
    x.setAttribute('aria-label',x.textContent+(yes?(sign<0?', sestupně':', vzestupně'):', seřadit'));
  });
  const n=records.length;
  $('count').textContent=q||f!=='all'?n+' / '+active.rows.length:n;
  if(offset>=n)offset=0;
  const root=$('records');root.replaceChildren();
  for(const r of records.slice(offset,offset+PAGE)){
    if(q&&!fold(r.title).includes(q)&&r.children?.some(c=>!c.main&&fold(c.title).includes(q)))expanded.add(r.id);
    root.append(item(r,largest));
    if(r.children?.length&&expanded.has(r.id))for(const sub of r.children)root.append(item(sub,largest,true));
  }
  if(!n){
    const msg=el('div','empty',f==='michal'&&!active.michal?'Michalův Mac zatím neposlal výpis relací.':q||f!=='all'?'Žádná relace neodpovídá výběru.':'Za toto období zatím žádné relace nevidíme.');
    if(q||f!=='all'){const reset=el('button',null,'Zobrazit všechny relace');reset.onclick=()=>{$('filter').value='all';$('search').value='';renderRows()};msg.append(reset)}
    root.append(msg);
  }
  $('page').hidden=n<=PAGE;$('pageInfo').textContent=(offset+1)+'–'+Math.min(offset+PAGE,n)+' z '+n;
  $('back').disabled=offset===0;$('next').disabled=offset+PAGE>=n;
}
function render(){
  active=data.weeks[Number($('week').value)||0];
  const w=active;
  $('weekName').textContent=period(w.end);$('weekBox').classList.toggle('only',data.weeks.length===1);$('week').disabled=data.weeks.length===1;
  $('weekBox').title='Od '+day(w.end-WEEK)+' '+hm(w.end-WEEK)+' do '+day(w.end)+' '+hm(w.end);
  drawGauge(w.used);sources(w);renderRows();
  const elapsed=w.end<=clock(),past=w!==data.weeks[0]||elapsed;
  $('reset').replaceChildren(past?'Konec období ':'Obnovení limitu ',el('b',null,format(w.end,{day:'numeric',month:'long'})+' v '+hm(w.end)));
  $('status').textContent='Aktualizováno '+when(w.at,clock());
  const notes=[];
  if(w===data.weeks[0]&&elapsed)notes.push('Zobrazené období už skončilo. Čekáme na první údaj z nového týdne.');
  else if(!past&&clock()-w.at>5400)notes.push('Poslední stav je starší než 90 minut. Nový výpis dorazí po připojení hlavního Macu.');
  if(w.incomplete)notes.push('Část místních záznamů se nepodařilo načíst.');
  if(w.relay==='invalid'||w.relay==='unavailable')notes.push('Nepodařilo se ověřit poslední výpis od Michala.');
  if(w.rows.some(r=>r.partial))notes.push('Pro část aktivity chybí váhy modelu nebo proběhla po vyčerpání limitu.');
  if(!w.cloud)notes.push('Katalog cloudových relací není dostupný.');
  if(w.used>0&&w.samples<6&&w.rows.length&&w.rows.every(r=>r.value==null))notes.push('Pro odhad podílů zatím chybí dostatek měření.');
  $('notice').textContent=notes.join(' ');$('notice').hidden=!notes.length;
  $('gate').hidden=true;$('actions').hidden=false;$('dashboard').hidden=false;
}
function loadWeeks(d){
  const selected=active&&active!==data?.weeks?.[0]?active.end:null;
  data=d;$('week').replaceChildren();
  data.weeks.forEach((w,i)=>{const o=el('option',null,period(w.end));o.value=String(i);$('week').append(o);if(w.end===selected)o.selected=true});
  render();
}
function getKey(s){return s.trim().split('#').pop().replace(/^k=/,'')}
async function decrypt(packet,key){
  const b=new Uint8Array(packet);
  if(new TextDecoder().decode(b.slice(0,5))!=='FDW01')throw new Error('format');
  const k=Uint8Array.from(atob(key.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  const cryptoKey=await crypto.subtle.importKey('raw',k,'AES-GCM',false,['decrypt']);
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:b.slice(5,17),additionalData:new TextEncoder().encode('FD-WEEK-1')},cryptoKey,b.slice(17));
  const v=JSON.parse(new TextDecoder().decode(plain));
  if(v.version!==1||!v.weeks?.length)throw new Error('format');
  return v;
}
async function refresh(which,manual=false){
  if(busy)return;busy=true;$('refresh').disabled=true;$('refresh').setAttribute('aria-busy','true');
  $('unlock').hidden=true;$('error').textContent='';$('gateText').textContent='Načítám přehled…';
  let phase=1;
  try{
    if(!/^[A-Za-z0-9_-]{43}$/.test(which))throw new Error('key');
    phase=2;
    const download=async(url,api)=>{
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),api?6500:8500);
      try{
        const r=await fetch(url,{headers:api?{Accept:'application/vnd.github.raw+json'}:{},credentials:'omit',
          cache:'no-store',referrerPolicy:'no-referrer',signal:controller.signal});
        if(!r.ok)throw new Error('fetch');
        const b=await r.arrayBuffer();
        if(new TextDecoder().decode(b.slice(0,5))!=='FDW01')throw new Error('format');
        return b;
      }finally{clearTimeout(timer)}
    };
    const stamp=Date.now();
    let packet,backup=false;
    try{packet=await download(primary+'&t='+stamp,true)}
    catch{backup=true;packet=await download(fallback+'?t='+stamp,false)}
    phase=3;
    const d=await decrypt(packet,which);
    phase=4;
    if(!data||d.weeks[0].at>=data.weeks[0].at)loadWeeks(d);
    secret=which;$('password').value='';
    if(location.hash!=='#'+secret)history.replaceState(null,'','#'+secret);
    if(manual)toast(backup?'Záložní kopie může mít několik minut zpoždění.':'Načten poslední uložený stav.');
  }catch(e){
    if(data){toast('Aktualizace se nezdařila. Zůstává poslední načtený stav.');return}
    const net=phase===2;
    $('gateText').textContent=net?'Data se nepodařilo stáhnout. Ověř připojení a zkus to znovu.':'Ověř, že máš celý soukromý odkaz včetně části za znakem #.';
    $('error').textContent=net?'':phase===4?'Přehled nelze zobrazit.':'Tento klíč přehled neodemkl.';
    $('unlock').hidden=false;
    if(net)$('password').value=which;
  }finally{busy=false;$('refresh').disabled=false;$('refresh').removeAttribute('aria-busy')}
}
$('unlock').onsubmit=e=>{e.preventDefault();refresh(getKey($('password').value))};
$('close').onclick=()=>$('detail').close();
$('detail').onclick=e=>{if(e.target===$('detail')){const a=$('detail').getBoundingClientRect();if(e.clientX<a.left||e.clientX>a.right||e.clientY<a.top||e.clientY>a.bottom)$('detail').close()}};
$('explain').onclick=explain;
$('refresh').onclick=()=>refresh(secret,true);
$('share').onclick=async()=>{
  const url=location.origin+location.pathname+'#'+secret;
  try{await navigator.clipboard.writeText(url);toast('Soukromý odkaz zkopírován. Každý s odkazem uvidí přehled.')}
  catch{modal('Soukromý odkaz',['Každý s tímto odkazem uvidí přehled.']);const a=el('input');a.value=url;a.readOnly=true;$('modalBody').append(a);a.select()}
};
$('week').onchange=()=>{offset=0;expanded.clear();$('search').value='';$('filter').value='all';render()};
$('search').oninput=$('filter').onchange=()=>{offset=0;renderRows()};
document.querySelectorAll('[data-sort]').forEach(b=>b.onclick=()=>{const k=b.dataset.sort;sign=order===k?-sign:['value','t'].includes(k)?-1:1;order=k;offset=0;renderRows()});
for(const [id,d] of [['back',-1],['next',1]])$(id).onclick=()=>{offset+=PAGE*d;renderRows();document.querySelector('.tools').scrollIntoView({block:'start'})};
if(location.hash.length>1)refresh(getKey(location.hash));else $('unlock').hidden=false;
addEventListener('hashchange',()=>location.reload());
setInterval(()=>{if(!document.hidden&&secret)refresh(secret)},300000);
addEventListener('visibilitychange',()=>{if(!document.hidden&&secret&&data&&clock()-data.weeks[0].at>300)refresh(secret)});
