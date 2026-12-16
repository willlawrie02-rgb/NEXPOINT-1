/* To-dos that tick themselves (Projects task 361; Will, 16 December 2026;
   migration 0124), as the company page's Open tasks and the Inbox's Tasks
   show them.

   When Will or Chris sends an email that does what a to-do says, the engine
   ticks the to-do and keeps a row saying which email and why
   (crm_todo_checks). When the email only probably does it, the row is a
   question on the to-do. This file reads those rows and draws the two things
   a person sees:

   - the question on an open to-do: "Claude asks: did the email of 3 December
     do this?", with Yes, tick it and No, leave it open;
   - what Claude ticked, each with the email, the reason and Put back.

   Loaded after jobs.js as <script src="todo.js?v=1"> by company.html and
   inbox.html only. Shared admin files are cached in browsers for up to four
   hours, so bump ?v= on every change, on both pages. It adds no styles: every
   class is crm.css's own.

   One global, NXTODO:
   - read(sb, {companyId}): the rows a page needs, read once. Before migration
     0124 is applied it returns an empty state and both pages are as they were.
   - ask(S, key, ctx), hidden(S, t), reopened(S, wsRows, ctx), ticks(S, days,
     kind), tickedPanel(S, ctx, days), doneRows(S, ctx, days), why(S, key, ctx),
     failed(S): what each page places. A to-do is named by taskKey(id) or wsKey(source,
     task), the same way the engine names it (todo_ticks.workspace_key).
   - ACT.todoAnswer and ACT.todoPutBack: the two presses. Each calls its
     function (crm_todo_answer, crm_todo_put_back: the engine's
     boards.TODO_RPCS) and then the page's own load. Neither writes a table
     and neither raises an intent: the function stamps the row, and the
     engine's step todo-ticks edits the file at the next sync.

   ctx: {sb, email (who is signed in), company(id) -> its name, reload()}. */
(function(){
'use strict';
const esc=NXCRM.esc, ms=NXShell.ms;

const TODO_FUNCTIONS={
  answer:'crm_todo_answer',
  put_back:'crm_todo_put_back',
};
const COLS='id,todo_kind,source,task,task_id,company_id,email_id,email_sent_at,email_subject,verdict,reason,ticked_at,asked_at,answer,answered_by,answered_at,put_back_by,put_back_at,left_at';
const isMissing=e=>!!e&&/does not exist|schema cache|Could not find/i.test(e.message||'');
const empty=()=>({missing:false,error:'',rows:[],links:{},ask:{},tick:{},back:{}});

/* The engine's own name for a tick box (tick._normalise, todo_ticks.workspace_key):
   the file without deals/ or leads/, and the words without the owner's name. */
const norm=t=>String(t==null?'':t).trim().replace(/^(Chris|Will)(?:\s+to\b|:)\s*/i,'').replace(/@(chris|will)\b/gi,'')
  .replace(/\s+/g,' ').trim().toLowerCase();
const wsKey=(source,task)=>String(source||'').replace(/^(deals|leads|archive)\//,'')+'\n'+norm(task);
const taskKey=id=>'task:'+id;
const keyOf=r=>r.todo_kind==='task'?taskKey(r.task_id):wsKey(r.source,r.task);

function index(S){
  S.ask={};S.tick={};S.back={};
  S.rows.slice().sort((a,b)=>a.id-b.id).forEach(r=>{
    const k=keyOf(r);
    if(r.put_back_at)S.back[k]=r;
    else if(r.ticked_at||(r.answer==='yes'&&!r.left_at))S.tick[k]=r;
    else if(r.asked_at&&!r.answer&&!r.left_at)S.ask[k]=r;
  });
  /* A to-do a person put back is never ticked or asked about again. */
  Object.keys(S.back).forEach(k=>{delete S.tick[k];delete S.ask[k];});
  Object.keys(S.tick).forEach(k=>{delete S.ask[k];});
  return S;
}

async function read(sb,opts){
  const S=empty();
  let q=sb.from('crm_todo_checks').select(COLS);
  if(opts&&opts.companyId!=null)q=q.eq('company_id',opts.companyId);
  const r=await q.in('verdict',['yes','unsure']).order('id',{ascending:false}).limit(1000);
  if(r.error){
    if(isMissing(r.error))S.missing=true;else S.error=r.error.message;
    return S;
  }
  S.rows=r.data||[];
  index(S);
  const ids=[...new Set([S.ask,S.tick].flatMap(m=>Object.values(m)).map(x=>x.email_id).filter(x=>x!=null))];
  if(ids.length){
    const m=await sb.from('crm_email_index').select('id,web_links').in('id',ids);
    (m.data||[]).forEach(e=>{S.links[e.id]=e.web_links;});
  }
  return S;
}

/* 3 December, with the year when it is not this one. */
function spoken(v){
  const d=new Date(v);
  if(!v||isNaN(d))return 'an unknown day';
  const zone={timeZone:'Europe/London'};
  const year=d.toLocaleDateString('en-GB',Object.assign({year:'numeric'},zone));
  const now=new Date().toLocaleDateString('en-GB',Object.assign({year:'numeric'},zone));
  return d.toLocaleDateString('en-GB',Object.assign({day:'numeric',month:'long'},zone))+(year===now?'':' '+year);
}
const shortDay=v=>{const d=new Date(v);return !v||isNaN(d)?'':d.toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'Europe/London'});};
function linked(r,S,ctx,words,cls){
  const link=NXCRM.outlookLink(S.links[r.email_id],ctx.email);
  return link?`<a class="linkish${cls?' '+cls:''}" href="${esc(link.href)}" target="_blank" rel="noopener noreferrer">${esc(words)}</a>`:esc(words);
}
const companyOf=(r,ctx)=>(ctx.company&&ctx.company(r.company_id))||'';
/* T5: "Email of 3 December to DOLA", linked to the email. */
function emailLine(r,S,ctx){
  const to=companyOf(r,ctx);
  return linked(r,S,ctx,`Email of ${spoken(r.email_sent_at)}`+(to?` to ${to}`:''));
}
const btn=(act,label,icon,data,cls)=>`<button type="button" class="btn sm${cls?' '+cls:''}" data-act="${act}"${
  Object.entries(data||{}).map(([k,v])=>` data-${k}="${esc(v)}"`).join('')}>${icon?ms(icon,'sm'):''}${esc(label)}</button>`;

/* T4: the question on an open to-do. Empty when the to-do has none. */
function ask(S,key,ctx){
  const r=S.ask[key];
  if(!r)return '';
  return `<div class="inline-choice"><span>Claude asks: did the ${linked(r,S,ctx,'email of '+spoken(r.email_sent_at),'blue')} do this?`+
    (r.reason?` <span class="picker-note">${esc(r.reason)}</span>`:'')+'</span>'+
    btn('todoAnswer','Yes, tick it','check',{check:r.id,yes:1},'primary')+
    btn('todoAnswer','No, leave it open','',{check:r.id,yes:0},'quiet')+'</div>';
}

/* A workspace tick box Claude ticked is not open, whatever the 07:00 list still says. */
const hidden=(S,t)=>!!S.tick[wsKey(t.source,t.task)];

/* T6: a tick box a person put back shows open at once, from the row, until the
   engine has unticked the file and the list holds it again. */
function reopenedRows(S,wsRows){
  const have=new Set((wsRows||[]).map(t=>wsKey(t.source,t.task)));
  return Object.keys(S.back).filter(k=>S.back[k].todo_kind==='workspace'&&!have.has(k)).map(k=>S.back[k]);
}
function reopened(S,wsRows,ctx,withCompany){
  return reopenedRows(S,wsRows).map(r=>{
    const co=withCompany?companyOf(r,ctx):'';
    return `<div class="task-row"><span class="tick locked" title="It can be ticked again after the next sync">${ms('schedule')}</span>`+
      `<div class="task-main"><span class="task-text">${esc(r.task)}</span><span class="task-meta">${co?`<span>${esc(co)}</span>`:''}`+
      `<span>Put back by ${esc(NXShell.personOf(r.put_back_by))}, ${esc(shortDay(r.put_back_at))}</span>`+
      '<span>It can be ticked again after the next sync</span></span></div></div>';
  }).join('');
}

/* What was ticked from an email in the last `days` days and not put back, newest first. */
function ticks(S,days,kind){
  const since=Date.now()-days*864e5, when=r=>r.ticked_at||r.answered_at;
  return Object.values(S.tick).filter(r=>(!kind||r.todo_kind===kind)&&new Date(when(r)).getTime()>=since)
    .sort((a,b)=>String(when(b)).localeCompare(String(when(a)))||b.id-a.id);
}
const who=r=>r.answer==='yes'?`${NXShell.personOf(r.answered_by)} said yes`:'Claude';
function tickRow(r,S,ctx){
  const when=r.ticked_at||r.answered_at;
  return `<div class="arch-row"><span class="arch-note" style="color:var(--fg-1)">${esc(r.task)}</span>`+
    `<span class="item-date">${esc(who(r))}, ${esc(shortDay(when))}</span>`+
    (r.ticked_at?btn('todoPutBack','Put back','undo',{check:r.id},'quiet'):'<span class="status-line">The file is ticked at the next sync</span>')+
    `<span class="arch-note">${emailLine(r,S,ctx)}${r.reason?': '+esc(r.reason):''}</span></div>`;
}
/* A read that failed is said, never shown as nothing ticked. */
const failed=S=>S.error?`<p class="picker-note">Could not read what Claude ticked: ${esc(S.error)}.</p>`:'';
/* The company page: folded below the open to-dos, closed until opened. */
function tickedPanel(S,ctx,days){
  const rows=ticks(S,days), note=failed(S);
  if(!rows.length)return note;
  return note+`<details class="archive inpanel"><summary>Ticked by Claude (${rows.length})</summary><div class="arch-body">${
    rows.map(r=>tickRow(r,S,ctx)).join('')}</div></details>`;
}
/* The Inbox's Done list: Claude's ticks in a file (a task Claude ticked is
   already a row of that list, and why() says why beside it). */
const doneRows=(S,ctx,days)=>ticks(S,days,'workspace').map(r=>tickRow(r,S,ctx)).join('');
function why(S,key,ctx){
  const r=S.tick[key];
  return r?`<span class="arch-note">${emailLine(r,S,ctx)}${r.reason?': '+esc(r.reason):''}</span>`:'';
}

/* The two presses. One call each; a second press on the same thing waits. */
const busy={};
async function press(name,payload,ctx,done){
  const k=name+':'+payload.check_id;
  if(busy[k])return false;
  busy[k]=true;
  try{
    const r=await ctx.sb.rpc(TODO_FUNCTIONS[name], { p: payload });
    if(r.error){
      const said=String(r.error.message||'');
      NXShell.toast(r.error.code==='P0001'?said.replace(/^crm(_[a-z_]+)?: /,''):`Could not save that: ${said}`);
      return false;
    }
    NXShell.toast(done);
    if(ctx.reload)await ctx.reload();
    return true;
  }finally{delete busy[k];}
}
const ACT={
  todoAnswer(el,ctx){
    const yes=String(el.dataset.yes)==='1';
    return press('answer',{check_id:Number(el.dataset.check),yes},ctx,yes?'Ticked':'Left open');
  },
  todoPutBack(el,ctx){return press('put_back',{check_id:Number(el.dataset.check)},ctx,'Put back');},
};

window.NXTODO={FUNCTIONS:TODO_FUNCTIONS,empty,read,norm,wsKey,taskKey,ask,hidden,reopened,reopenedRows,ticks,tickedPanel,doneRows,why,failed,ACT};
})();
