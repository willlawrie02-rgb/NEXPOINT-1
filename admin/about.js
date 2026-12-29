/* NexPoint CRM: the one About (plan 115, stage 1; Will, 22 and 23 December
   2026; migration 0140).

   One box for a company, the same on the company page and in a Prospects
   row: Trading, What they do, Kit, Where they sell and Head office, in full
   sentences, with the day it was checked and the pages it was checked from.
   A company with a folder also has What we know from speaking to them.

   A person presses the pencil on a line, types and saves. Their words show
   in place of research's line from then on, and research's own line is kept
   beside them, so Take back shows it again. The save is one function
   (crm_edit_about_line; the engine's list is boards.ABOUT_RPCS), called from
   here and nowhere else.

   This file draws and saves; a page only places the box. Before migration
   0140 is applied read() says so, has() is false, and a page draws what it
   drew before. */
(function(){
'use strict';
const esc=NXCRM.esc, ms=NXShell.ms;

/* The one function this file calls, by the name a press uses. */
const ABOUT_FUNCTIONS={edit_line:'crm_edit_about_line'};

const COLS='id,company_id,queue_row,found,trading,trading_line,what_they_do,kit,where_they_sell,head_office,head_office_kind,head_office_page,other_sites,pages,spoken,tried,origin,checked_at';
const EDIT_COLS='id,about_id,line,words,by,at,research_says';
/* A line's name on the page, and the column that holds what research wrote for it. */
const WORD={trading:'Trading',what_they_do:'What they do',kit:'Kit',where_they_sell:'Where they sell',head_office:'Head office',spoken:'What we know from speaking to them'};
const OWN={trading:'trading_line',what_they_do:'what_they_do',kit:'kit',where_they_sell:'where_they_sell',head_office:'head_office',spoken:'spoken'};
const TRADING={trading:['ok','check','Still trading'],closed:['err','block','No longer trading'],acquired:['','swap_horiz','Taken over'],unknown:['','help','Not known']};
const LINE_MAX=900;
const isMissing=e=>!!e&&/does not exist|schema cache|Could not find/i.test(e.message||'');
const keyOf=r=>r.company_id!=null?'c'+r.company_id:'q'+r.queue_row;
const empty=()=>({missing:false,error:'',by:{},edits:{}});
/* The line being edited, and what has been typed into it: kept here, so a page that redraws itself loses neither. */
const UI={open:null,draft:''};

/* One company's About with its full text ({companyId}), or every About of a
   row still on Prospects ({prospects:true}; the full text is left out of a
   list that long). A missing table is said as missing; any other failure is
   said as an error, never shown as no About. */
async function read(sb,want){
  const S=empty(), one=want.companyId!=null;
  let q=sb.from('crm_about').select(one?COLS+',full_text':COLS);
  q=one?q.eq('company_id',want.companyId):q.gte('queue_row',1).is('company_id',null);
  const a=await q.order('id',{ascending:false}).limit(1000);
  if(a.error){if(isMissing(a.error))S.missing=true;else S.error=a.error.message;return S;}
  const rows=a.data||[];
  if(!rows.length)return S;
  let e=sb.from('crm_about_lines').select(EDIT_COLS).eq('active',true);
  if(one)e=e.eq('about_id',rows[0].id);
  /* Newest first: past the cap it is the oldest edits that are left out, never the ones just made. */
  e=await e.order('id',{ascending:false}).limit(2000);
  /* A person's words not read is not "nobody edited it": the box is not drawn, and the page says why. */
  if(e.error){S.error=e.error.message;return S;}
  rows.forEach(r=>{S.by[keyOf(r)]=r;});
  (e.data||[]).forEach(x=>{(S.edits[x.about_id]=S.edits[x.about_id]||{})[x.line]=x;});
  return S;
}
const has=(S,key)=>!!S&&!S.missing&&!S.error&&!!S.by[key];
const find=(S,id)=>Object.values(S.by).find(a=>String(a.id)===String(id))||null;
const editOf=(S,a,line)=>(S.edits[a.id]||{})[line]||null;
/* What the page shows for a line: a person's words where there are any, else research's. */
const shown=(S,a,line)=>{const ed=editOf(S,a,line);return ed?ed.words:(a[OWN[line]]||'');};

const list=items=>items.length<2?items.join(''):items.slice(0,-1).join(', ')+' and '+items[items.length-1];
const isWeb=u=>/^https?:\/\//i.test(String(u||''));
/* A page by its address without the scheme: 3dee.hu, or 3dee.hu/kapcsolat. */
function pageName(u){
  try{
    const x=new URL(u), path=x.pathname.replace(/\/+$/,''), name=x.hostname.replace(/^www\./,'')+path;
    return name.length>48?name.slice(0,47)+'\u2026':name;
  }catch(e){return String(u||'');}
}
const pageLink=p=>isWeb(p.url)?`<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer"${p.title?` title="${esc(p.title)}"`:''}>${esc(pageName(p.url))}</a>`:esc(pageName(p.url));

const pen=(a,line)=>`<button type="button" class="btn sm quiet" data-act="aboutEdit" data-about="${esc(a.id)}" data-line="${line}" aria-label="Edit ${esc(WORD[line])}" title="Edit this line">${ms('edit','sm')}</button>`;
function editor(S,a,line){
  const ed=editOf(S,a,line), own=a[OWN[line]]||'', at=` data-about="${esc(a.id)}" data-line="${line}"`;
  return `<div class="ab-edit"><textarea class="input" id="about-words" rows="4" maxlength="${LINE_MAX}" aria-label="${esc(WORD[line])}">${esc(UI.draft)}</textarea>`+
    '<p class="picker-note">Your words show in place of research\u2019s line. Research never writes over them.</p>'+
    (ed&&own?`<p class="picker-note">Research wrote: ${esc(own)}</p>`:'')+
    `<div class="actions"><button type="button" class="btn sm primary" data-act="aboutSave"${at}>Save the line</button>`+
    '<button type="button" class="btn sm quiet" data-act="aboutCancel">Cancel</button>'+
    (ed?`<button type="button" class="btn sm" data-act="aboutTakeBack"${at}>${ms('undo','sm')}Take back the edit</button>`:'')+'</div></div>';
}
/* One line: its name, who edited it if a person did, its words (or that there are none), the pencil, and anything said under it. */
function lineHtml(S,a,line,o){
  const ed=editOf(S,a,line), words=shown(S,a,line);
  const lab=`<span class="tg-label ab-lab">${esc(WORD[line])}${ed?`<span class="tag mini">Edited by ${esc(NXShell.personOf(ed.by)||'a person')}</span>`:''}</span>`;
  if(UI.open===a.id+':'+line)return `<div class="ab-line">${lab}${editor(S,a,line)}</div>`;
  return `<div class="ab-line">${lab}${words?`<p class="fact">${esc(words)}</p>`:`<p class="fact muted">${esc(o.blank||'Not found on the pages read.')}</p>`}`+
    `${o.canEdit?pen(a,line):''}${o.under?`<p class="picker-note ab-under">${o.under}</p>`:''}</div>`;
}
/* Head office: the address with its postcode, what kind of address it is and the page it was read
   from, and the other sites by town. With none it says Not found: research never guesses one. */
function headOffice(S,a,o){
  const ed=editOf(S,a,'head_office'), sites=(Array.isArray(a.other_sites)?a.other_sites:[]).map(String).filter(Boolean), said=[];
  if(!ed&&a.head_office){
    const from=a.head_office_page?`, read from ${pageLink({url:a.head_office_page})}`:'';
    said.push(a.head_office_kind==='registered'?`Its registered office${from}. No working address was found.`:`Its own working address${from}.`);
  }
  if(sites.length)said.push(`Other sites: ${esc(list(sites))}.`);
  else if(!ed&&a.head_office)said.push('No other sites were found.');
  return lineHtml(S,a,'head_office',{canEdit:o.canEdit,blank:'Not found.',under:said.join(' ')});
}
/* When it was checked, and from which pages. A rewrite from what was on file says that instead. */
function checkedLine(a){
  const pages=(Array.isArray(a.pages)?a.pages:[]).filter(p=>p&&p.url), day=esc(NXCRM.fmtDate(a.checked_at));
  const words=pages.length?`Checked ${day} from ${pages.length===1?'1 page':pages.length+' pages'}: ${list(pages.map(pageLink))}.`
    :a.origin==='rewrite'?`Written ${day} from the research already on file. No page was read again.`
    :`Checked ${day}. No page could be read.`;
  return `<p class="ab-checked">${ms('fact_check','sm')}<span>${words}</span></p>`;
}

/* The box. o.folder: the company has a folder, so it also has What we know from speaking to them.
   o.actions and o.extra are a page's own HTML, placed under the checked line and at the foot. */
function box(S,key,o){
  o=o||{};
  if(!has(S,key))return '';
  const a=S.by[key], canEdit=o.canEdit!==false, st=TRADING[a.trading]||TRADING.unknown;
  let h='<section class="panel ab-box"><div class="panel-head"><h2>About</h2>'+
    (a.found===false?`<span class="st">${ms('help')}Not found</span>`:`<span class="st${st[0]?' '+st[0]:''}">${ms(st[1])}${st[2]}</span>`)+'</div>';
  if(a.found===false)h+=`<p class="fact">We could not find this company.${a.tried?' '+esc(a.tried):''}</p>`;
  else h+=`<div class="ab-lines">${['trading','what_they_do','kit','where_they_sell'].map(l=>lineHtml(S,a,l,{canEdit})).join('')}${headOffice(S,a,{canEdit})}</div>`;
  h+=checkedLine(a);
  if(a.full_text)h+=`<details class="more"><summary>Full research</summary><pre class="profile-md">${esc(a.full_text)}</pre></details>`;
  h+=o.actions||'';
  if(o.folder&&a.company_id!=null)h+='<div class="ab-spoken">'+lineHtml(S,a,'spoken',{canEdit,blank:'Nothing yet.',
    under:'Written from your notes, your emails and the profile. Research never writes over it.'})+'</div>';
  return h+(o.extra||'')+'</section>';
}

/* What is typed is kept as it is typed, so a redraw puts it back. */
document.addEventListener('input',e=>{const t=e.target;if(t&&t.id==='about-words')UI.draft=t.value;});

/* The press. One call; a second press on the same line waits for the first. */
const busy={};
async function press(name,payload,ctx,done){
  const k=payload.about_id+':'+payload.line;
  if(busy[k])return false;
  busy[k]=true;
  try{
    const r=await ctx.sb.rpc(ABOUT_FUNCTIONS[name], { p: payload });
    if(r.error){
      const said=String(r.error.message||'');
      NXShell.toast(r.error.code==='P0001'?said.replace(/^crm(_[a-z_]+)?: /,''):`Could not save that: ${said}`);
      return false;
    }
    UI.open=null;UI.draft='';
    NXShell.toast(r.data&&r.data.changed===false?'Nothing changed.':done);
    if(ctx.reload)await ctx.reload();
    return true;
  }finally{delete busy[k];}
}
/* ctx: {sb, state() the page's read, redraw() and reload()}. */
const ACT={
  aboutEdit(el,ctx){
    const S=ctx.state(), a=find(S,el.dataset.about), line=el.dataset.line;
    if(!a||!WORD[line])return false;
    UI.open=a.id+':'+line;UI.draft=shown(S,a,line);
    ctx.redraw();
    const t=document.getElementById('about-words');
    if(t&&t.focus)t.focus();
    return true;
  },
  aboutCancel(el,ctx){UI.open=null;UI.draft='';ctx.redraw();return true;},
  aboutSave(el,ctx){
    const words=String(UI.draft||'').replace(/\s+/g,' ').trim();
    if(!words){NXShell.toast('Write the line first.');return false;}
    if(words.length>LINE_MAX){NXShell.toast(`Keep the line to ${LINE_MAX} characters at most; this one is ${words.length}.`);return false;}
    return press('edit_line',{about_id:Number(el.dataset.about),line:el.dataset.line,words},ctx,'Saved. Your words show from now on.');
  },
  aboutTakeBack(el,ctx){
    return press('edit_line',{about_id:Number(el.dataset.about),line:el.dataset.line,take_back:true},ctx,'Taken back. Research\u2019s line shows again.');
  },
};

window.NXABOUT={FUNCTIONS:ABOUT_FUNCTIONS,WORD,LINE_MAX,empty,read,has,keyOf,box,ACT,ui:UI};
})();
