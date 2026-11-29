const DB = window.CARDS; // cards.json から読み込み（index.html のローダー参照）
const byId = Object.fromEntries(DB.map(c=>[c.id,c]));
const $ = s=>document.querySelector(s);
const sleep = ms=>new Promise(r=>setTimeout(r,ms));
const shuffle = a=>{for(let i=a.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[a[i],a[j]]=[a[j],a[i]]}return a};
const START_LP = 4000;
let G = null, uidc = 0;
let NET = null; // 通信対戦中の接続情報（net.js）。role: 'host' | 'guest'
const isHost = ()=>!!(NET && NET.role==='host' && G && G.online);
const isGuest = ()=>!!(NET && NET.role==='guest');

function show(id){document.querySelectorAll('.screen').forEach(s=>s.classList.toggle('on',s.id===id));window.scrollTo(0,0)}

/* ---------- card helpers ---------- */
function inst(id, owner){
  const d = byId[id];
  return {...d, uid:++uidc, owner, atkMod:0, defMod:0, tmp:0, pos:'atk', sumT:-9, posT:-9, atkUsed:0, guardT:-9, setT:-9};
}
function resetInst(c){Object.assign(c,{atkMod:0,defMod:0,tmp:0,pos:'atk',sumT:-9,posT:-9,atkUsed:0,guardT:-9,setT:-9})}
function frame(c){return c.kind==='monster' ? (c.eff?'effect':'normal') : c.kind}
function onField(c){return G && G.p.some(P=>P.m.includes(c))}
function atkOf(c){
  let a = c.atk + c.atkMod + c.tmp;
  if(c.eff==='ally' && G){const P=G.p[c.owner]; if(P.m.includes(c)) a += c.val * P.m.filter(x=>x && x!==c).length;}
  return Math.max(0,a);
}
function defOf(c){return Math.max(0,c.def + c.defMod)}
function maxAtk(c){return c.eff==='double'?2:1}
function tribNeed(c){return c.level>=7?2:c.level>=5?1:0}
function mons(pi){return G.p[pi].m.map((c,i)=>({c,i})).filter(x=>x.c)}
function emptyM(pi){return G.p[pi].m.indexOf(null)}
function emptyST(pi){return G.p[pi].st.indexOf(null)}

/* ---------- decks / rarity ---------- */
const STRONG=['wipe','destroyTop','bounce','killAttacker','pitfall','counterSpell'];
function rarity(c){
  if(c.kind==='monster') return c.level>=7?'UR':c.level>=5?'R':(c.eff?'UC':'C');
  return STRONG.includes(c.eff)?'R':'UC';
}
const POOL={C:[],UC:[],R:[],UR:[]};
DB.forEach(c=>{c.rar=rarity(c); POOL[c.rar].push(c.id);});
const DIFF={easy:{label:'やさしい',desc:'CPUは弱いハト中心・ボスなし・罠をよく忘れる',packs:7},
            normal:{label:'ふつう',desc:'あなたと同じ条件のデッキ',packs:10},
            hard:{label:'つよい',desc:'CPUは強いハト中心・ボス2体入り',packs:13}};
function monVal(c){return c.atk + (c.eff?250:0) + c.def*0.15}
function randomDeckIds(level){
  const ms=DB.filter(c=>c.kind==='monster');
  let low=ms.filter(c=>c.level<=4).sort((a,b)=>monVal(a)-monVal(b));
  const cut=Math.floor(low.length*0.6);
  if(level==='easy') low=low.slice(0,cut);
  if(level==='hard') low=low.slice(low.length-cut);
  const cfg={easy:[18,2,0,5,3],normal:[15,3,1,7,4],hard:[14,3,2,7,4]}[level];
  let sp=DB.filter(c=>c.kind==='spell'), tr=DB.filter(c=>c.kind==='trap');
  if(level==='easy'){ sp=sp.filter(c=>!STRONG.includes(c.eff)); tr=tr.filter(c=>!STRONG.includes(c.eff)); }
  return [...shuffle(low).slice(0,cfg[0]),
    ...shuffle(ms.filter(c=>c.level>=5&&c.level<=6)).slice(0,cfg[1]),
    ...shuffle(ms.filter(c=>c.level>=7)).slice(0,cfg[2]),
    ...shuffle(sp).slice(0,cfg[3]),...shuffle(tr).slice(0,cfg[4])].map(c=>c.id);
}
function deckFromIds(ids,owner){return shuffle(ids.map(id=>inst(id,owner)))}
function openPackIds(){
  const r=a=>a[Math.random()*a.length|0];
  const stUC=DB.filter(c=>c.kind!=='monster'&&c.rar==='UC').map(c=>c.id), stR=DB.filter(c=>c.kind!=='monster'&&c.rar==='R').map(c=>c.id);
  const monUC=POOL.UC.filter(id=>byId[id].kind==='monster');
  const ids=[r(POOL.C),r(POOL.C),Math.random()<0.4?r(monUC):r(POOL.C),Math.random()<0.25?r(stR):r(stUC),Math.random()<0.15?r(POOL.UR):r(POOL.R)];
  return ids;
}
/* pick best ≤30 from a list of ids; returns indices into list */
function autoBuildIdx(ids,size=30){
  const cs=ids.map((id,idx)=>({idx,c:byId[id]}));
  const take=(arr,n)=>arr.slice(0,n).map(x=>x.idx);
  const byV=(a,b)=>monVal(b.c)-monVal(a.c);
  const low=cs.filter(x=>x.c.kind==='monster'&&x.c.level<=4).sort(byV);
  const mid=cs.filter(x=>x.c.kind==='monster'&&x.c.level>=5&&x.c.level<=6).sort(byV);
  const hi=cs.filter(x=>x.c.kind==='monster'&&x.c.level>=7).sort(byV);
  const spPri=x=>(STRONG.includes(x.c.eff)?2000:0)+({draw:900,drawheal:700,equip:600,tmp:500,heal:300}[x.c.eff]||400)+Math.random();
  const sp=cs.filter(x=>x.c.kind==='spell').sort((a,b)=>spPri(b)-spPri(a));
  const tr=cs.filter(x=>x.c.kind==='trap').sort((a,b)=>spPri(b)-spPri(a));
  let out=[...take(low,17),...take(mid,3),...take(hi,2),...take(sp,6),...take(tr,4)];
  if(out.length<size){
    const rest=[...low,...mid,...sp,...tr,...hi].filter(x=>!out.includes(x.idx));
    out=out.concat(rest.slice(0,size-out.length).map(x=>x.idx));
  }
  return out.slice(0,size);
}

/* ---------- save ---------- */
let SAVE={coll:[],deck:[],wins:0,losses:0};
function loadSave(){try{const s=JSON.parse(localStorage.getItem('poppo_duel_v1')||'null'); if(s&&Array.isArray(s.coll)) SAVE=Object.assign(SAVE,s);}catch(e){}}
function store(){try{localStorage.setItem('poppo_duel_v1',JSON.stringify(SAVE));}catch(e){}}
loadSave();

/* ---------- rendering ---------- */
function statBar(c){
  if(c.kind!=='monster') return c.kind==='spell'?'魔法':'罠';
  if(c.pos==='def'){const d=defOf(c), cls=d>c.def?'up':d<c.def?'dn':''; return `DEF <span class="${cls}">${d}</span>`}
  const a=atkOf(c), cls=a>c.atk?'up':a<c.atk?'dn':''; return `ATK <span class="${cls}">${a}</span>`;
}
function cardHTML(c, opt={}){
  if(opt.back) return `<div class="card back ${opt.small?'small':''}"></div>`;
  const cls = ['card',frame(c)];
  if(opt.small) cls.push('small');
  if(opt.field && c.pos==='def') cls.push('def');
  if(opt.extra) cls.push(opt.extra);
  if(G && G.fx[c.uid]) cls.push(G.fx[c.uid]);
  let inner = `<img src="${c.img}" alt="">`;
  if(opt.hand) inner = `<div class="nmtag">${c.name}</div>`+inner;
  if(opt.rar) inner += `<div class="rb ${c.rar}">${c.rar}</div>`;
  if(!opt.small){
    if(opt.field) inner += `<div class="bar">${statBar(c)}</div>`;
    else inner += `<div class="bar">${c.kind==='monster'?`★${c.level} ${c.atk}`:(c.kind==='spell'?'魔法':'罠')}</div>`;
  }
  return `<div class="${cls.join(' ')}">${inner}</div>`;
}
function bigHTML(c){
  const f = frame(c);
  const type = c.kind==='monster' ? `【鳩族／${c.attr}${c.eff?'／効果':''}】` : c.kind==='spell' ? '【魔法カード】' : '【罠カード】';
  let ad = '';
  if(c.kind==='monster'){
    const live = G && onField(c);
    const a = live?atkOf(c):c.atk, d = live?defOf(c):c.def;
    const ca = a>c.atk?'up':a<c.atk?'dn':'', cd = d>c.def?'up':d<c.def?'dn':'';
    ad = `<div class="ad">ATK/<span class="${ca}">${a}</span>　DEF/<span class="${cd}">${d}</span></div>`;
  }
  return `<div class="big ${f}">
    <div class="bn">${c.name}<span>${c.rar}${c.kind==='monster'?'':c.kind==='spell'?'・魔':'・罠'}</span></div>
    <div class="stars">${c.kind==='monster'?'★'.repeat(c.level):''}</div>
    <div class="pic"><img src="${c.img}"></div>
    <div class="txt"><b>${type}</b>${c.text}</div>${ad}</div>`;
}
function hdrHTML(pi){
  const P=G.p[pi];
  const pct = Math.max(0,Math.min(100,P.lp/START_LP*100));
  return `<div class="nm">${P.name}</div>
    <div class="lpbox"><div class="lpnum">LP ${P.lp}</div><div class="lpbar"><i style="width:${pct}%"></i></div></div>
    <div class="chips">${pi===1?`<div class="chip">手札 ${P.hand.length}</div>`:''}<div class="chip">山 ${P.deck.length}</div><div class="chip" onclick="showGY(${pi})">墓 ${P.gy.length}</div></div>`;
}
function render(){
  if(!G) return;
  const sel = G.sel;
  for(const pi of [0,1]){
    const P=G.p[pi];
    $('#hdr'+pi).innerHTML = hdrHTML(pi);
    $('#m'+pi).innerHTML = P.m.map((c,i)=>{
      const k=`${pi}-m-${i}`;
      let ex='';
      if(c && pi===0 && !sel && myTurnIdle() && G.phase==='battle' && canAttack(0,c)) ex='can';
      if(c && c.atkUsed>=maxAtk(c) && G.cur===pi && G.phase==='battle') ex='used';
      return `<div class="slot ${sel&&sel.keys.has(k)?'cand':''}" onclick="clickSlot(${pi},'m',${i})">${c?cardHTML(c,{field:1,extra:ex}):''}</div>`;
    }).join('');
    $('#st'+pi).innerHTML = P.st.map((c,i)=>{
      const k=`${pi}-st-${i}`;
      return `<div class="slot st ${sel&&sel.keys.has(k)?'cand':''}" onclick="clickSlot(${pi},'st',${i})">${c?cardHTML(c,{small:1,back:pi===1}):''}</div>`;
    }).join('');
  }
  // mid
  let mid = `<div class="logline" onclick="showLog()">${G.log[G.log.length-1]||''}</div><div class="ctrl">`;
  if(sel){
    mid += `<div class="prompt">${sel.prompt}</div><div class="sp"></div>`;
    sel.extras.forEach((e,i)=> mid += `<button class="btn go" onclick="selDone(G.sel.extras[${i}].value)">${e.label}</button>`);
    if(sel.cancellable) mid += `<button class="btn" onclick="selDone(null)">やめる</button>`;
  } else {
    const mine = G.cur===0;
    mid += `<div class="phase ${mine?'':'cpu'}">T${G.turn} ${mine?'あなた':(G.online?G.p[1].name:'CPU')}・${G.phase==='main'?'メイン':'バトル'}</div><div class="sp"></div>`;
    if(mine && G.phase==='main') mid += `<button class="btn" ${(!myTurnIdle()||G.turn===1)?'disabled':''} onclick="toBattle()">バトルへ</button>`;
    if(mine) mid += `<button class="btn red" ${!myTurnIdle()?'disabled':''} onclick="playerEnd()">ターン終了</button>`;
    else mid += `<div class="prompt" style="color:#ff9b9b">${G.online?'相手のターン…':'CPU思考中…'}</div>`;
  }
  $('#mid').innerHTML = mid + '</div>';
  // hand
  $('#hand').innerHTML = G.p[0].hand.map((c,i)=>`<div onclick="clickHand(${i})">${cardHTML(c,{hand:1,extra:handPlayable(c)?'playable':''})}</div>`).join('');
  if(isHost()) netSchedule();
}
function myTurnIdle(){return G && !G.over && G.cur===0 && !G.busy && !G.sel && !(NET && NET.wait)}

/* ---------- log & fx ---------- */
function log(m){G.log.push(m); render();}
function floatNum(pi, txt, color){
  if(isHost()) netSend({t:'float',pi:1-pi,txt,color});
  const d=document.createElement('div'); d.className='float'; d.textContent=txt; d.style.color=color;
  d.style.top = pi===1 ? '12%' : '62%';
  $('#fx').appendChild(d); setTimeout(()=>d.remove(),1300);
}
async function flash(c, label, ms=1100){
  const d=document.createElement('div'); d.className='flash';
  d.innerHTML=`<div class="lbl">${label}</div>${bigHTML(c)}`;
  document.body.appendChild(d); await sleep(ms); d.remove();
}
/* viewer: 0=自分の画面, 1=相手(CPUなら誰にも見せない／通信ならゲストに送る), 'all'=両方 */
async function flashTo(viewer, c, label, ms=1100){
  if(isHost() && viewer!==0) netSend({t:'flash',uid:c.uid,id:c.id,label,ms});
  if(viewer===1){ if(isHost()) await sleep(ms); return; }
  await flash(c,label,ms);
}
async function fxCard(c, cls, ms=450){G.fx[c.uid]=cls; render(); await sleep(ms); delete G.fx[c.uid]; render();}

/* ---------- modal ---------- */
let modalCb=null, modalBtns=[];
function modal(inner, btns, dismiss=true){
  modalBtns=btns;
  const m=$('#modal');
  m.innerHTML = `<div class="mbox" onclick="event.stopPropagation()">${inner}<div class="mbtns">${btns.map((b,i)=>`<button class="${b.cls||''}" onclick="modalPick(${i})">${b.label}</button>`).join('')}</div></div>`;
  m.classList.add('on');
  m.onclick = dismiss ? ()=>modalPick(-1) : null;
  return new Promise(r=>modalCb=r);
}
function modalPick(i){
  $('#modal').classList.remove('on');
  const cb=modalCb; modalCb=null;
  if(cb) cb(i>=0 && modalBtns[i] ? modalBtns[i].value : null);
}

/* ---------- selection ---------- */
function pick(prompt, keys, extras=[], cancellable=true){
  return new Promise(res=>{G.sel={keys:new Set(keys),prompt,extras,cancellable,res}; render();});
}
function selDone(v){const s=G.sel; if(!s) return; G.sel=null; render(); s.res(v);}

/* ---------- core actions ---------- */
function draw(pi,n=1){
  const P=G.p[pi];
  for(let k=0;k<n;k++){
    if(!P.deck.length){ log(`${P.name}の山札が尽きた！`); gameOver(1-pi); return; }
    P.hand.push(P.deck.pop());
  }
}
function dmg(pi,n){
  if(n<=0||G.over) return;
  const P=G.p[pi]; P.lp=Math.max(0,P.lp-n);
  floatNum(pi,'-'+n,'#ff6b6b'); render();
  if(P.lp<=0) gameOver(1-pi);
}
function heal(pi,n){G.p[pi].lp+=n; floatNum(pi,'+'+n,'#7dff9a'); render();}
function toGY(c){resetInst(c); G.p[c.owner].gy.push(c);}
function destroyM(pi,slot){const c=G.p[pi].m[slot]; if(!c) return; G.p[pi].m[slot]=null; toGY(c);}
function battleDestroy(pi,slot){
  const c=G.p[pi].m[slot]; if(!c) return false;
  if(c.eff==='guard' && c.guardT!==G.turn){ c.guardT=G.turn; log(`「${c.name}」は踏みとどまった！（戦闘破壊されない）`); return false; }
  destroyM(pi,slot); return true;
}
function toHand(pi,slot){const c=G.p[pi].m[slot]; if(!c) return; G.p[pi].m[slot]=null; resetInst(c); G.p[c.owner].hand.push(c);}
function canAttack(pi,c){
  return G.phase==='battle' && G.cur===pi && G.turn>1 && !G.battleEnded && c.pos==='atk' && c.atkUsed<maxAtk(c);
}

async function summon(pi, handIdx, pos, tribs=[]){
  const P=G.p[pi];
  const c=P.hand.splice(handIdx,1)[0];
  tribs.forEach(s=>destroyM(pi,s));
  const slot=emptyM(pi);
  P.m[slot]=c; c.pos=pos; c.sumT=G.turn; c.atkUsed=0;
  G.ns=true;
  log(`${P.name}は「${c.name}」を${tribs.length?'リリースして':''}${pos==='atk'?'攻撃':'守備'}表示で召喚！`);
  await flashTo(1-pi,c,'召喚！',900);
  const t = await trapCheck(1-pi,'summon',{card:c,pi,slot});
  if(G.over) return;
  if(t){
    if(t.eff==='pitfall'){ destroyM(pi,slot); log(`「${c.name}」は穴に落ちた…`); render(); return; }
    if(t.eff==='aura'){ c.atkMod-=t.val; log(`「${c.name}」のATKが${t.val}ダウン！`); }
  }
  await onSummonEffect(pi,c);
  render();
}
async function onSummonEffect(pi,c){
  const op=1-pi;
  switch(c.eff){
    case 'draw': draw(pi,1); log(`「${c.name}」の効果：1枚ドロー`); break;
    case 'burn': log(`「${c.name}」の効果：${c.val}ダメージ！`); dmg(op,c.val); break;
    case 'heal': log(`「${c.name}」の効果：LPを${c.val}回復`); heal(pi,c.val); break;
    case 'weaken': {
      const t = mons(op).sort((a,b)=>atkOf(b.c)-atkOf(a.c))[0];
      if(t){ t.c.atkMod-=c.val; log(`「${c.name}」の効果：「${t.c.name}」のATKを${c.val}ダウン`); await fxCard(t.c,'hit'); }
      break;
    }
  }
}
function spellNeeds(c){
  return {equip:'own',equipheal:'own',tmp:'own',bounce:'oppM',eatST:'oppST'}[c.eff]||null;
}
function canPlaySpell(pi,c){
  const op=1-pi;
  switch(c.eff){
    case 'equip':case 'equipheal':case 'tmp':case 'tmpAll': return mons(pi).length>0;
    case 'destroyTop':case 'bounce': return mons(op).length>0;
    case 'wipe': return mons(0).length+mons(1).length>0;
    case 'eatST': return G.p[op].st.some(x=>x);
    default: return true;
  }
}
async function playSpell(pi, c, target){
  const P=G.p[pi], op=1-pi;
  const hi=P.hand.indexOf(c); if(hi<0) return;
  P.hand.splice(hi,1);
  log(`${P.name}は魔法「${c.name}」を発動！`);
  await flashTo(1-pi,c,'魔法発動！',1000);
  const t = await trapCheck(op,'spell',{card:c,pi});
  if(G.over) return;
  if(t){ log(`「${c.name}」は無効になった！`); toGY(c); render(); return; }
  switch(c.eff){
    case 'heal': heal(pi,c.val); break;
    case 'draw': draw(pi,c.val); break;
    case 'drawheal': draw(pi,1); heal(pi,500); break;
    case 'drawheal2': heal(pi,800); draw(pi,1); break;
    case 'overtime': draw(pi,3); dmg(pi,1000); break;
    case 'destroyTop': {
      const x=mons(op).sort((a,b)=>atkOf(b.c)-atkOf(a.c))[0];
      if(x){ await fxCard(x.c,'hit'); destroyM(op,x.i); log(`「${x.c.name}」を破壊！`);} break;
    }
    case 'wipe': for(const p of [0,1]) for(let i=0;i<3;i++) destroyM(p,i); log('フィールドのモンスターが全滅した…'); break;
    case 'bounce': if(G.p[op].m[target]){ log(`「${G.p[op].m[target].name}」は出張に行った（手札へ）`); toHand(op,target);} break;
    case 'eatST': { const s=G.p[op].st[target]; if(s){ G.p[op].st[target]=null; toGY(s); log(`伏せカード「${s.name}」を食べた！`);} break; }
    case 'equip': case 'equipheal': { const m=P.m[target]; if(m){ m.atkMod+=c.val[0]; m.defMod+=c.val[1]; log(`「${m.name}」がパワーアップ！`); await fxCard(m,'lunge'); } if(c.eff==='equipheal') heal(pi,300); break; }
    case 'tmp': { const m=P.m[target]; if(m){ m.tmp+=c.val; log(`「${m.name}」のATKがこのターン${c.val}アップ！`); await fxCard(m,'lunge'); } break; }
    case 'tmpAll': mons(pi).forEach(x=>x.c.tmp+=c.val); log(`自分のモンスター全員のATKがこのターン${c.val}アップ！`); break;
  }
  toGY(c); render();
}
function setTrap(pi,c){
  const P=G.p[pi]; const s=emptyST(pi); if(s<0) return;
  P.hand.splice(P.hand.indexOf(c),1);
  P.st[s]=c; c.setT=G.turn;
  log(`${P.name}はカードを1枚伏せた`);
}

/* ---------- traps ---------- */
function trigOK(c,type,ctx){
  const atkT=['negate','negateEnd','killAttacker','negateHeal','hatoCheck','escape'];
  if(type==='attack') return atkT.includes(c.eff) && (c.eff!=='escape' || !!ctx.target);
  if(type==='summon') return (c.eff==='pitfall' && atkOf(ctx.card)>=c.val) || c.eff==='aura';
  if(type==='spell') return c.eff==='counterSpell';
  return false;
}
async function trapCheck(defPi,type,ctx){
  const P=G.p[defPi];
  const usable=P.st.map((c,i)=>({c,i})).filter(x=>x.c && x.c.kind==='trap' && x.c.setT<G.turn && trigOK(x.c,type,ctx));
  if(!usable.length) return null;
  let ch;
  if(defPi===1) ch = G.online ? await netAskTrap(usable,type,ctx)
    : (G.diff==='easy' && Math.random()<0.5) ? null : cpuTrap(usable,type,ctx);
  else{
    const src = type==='attack'?ctx.attacker:ctx.card;
    ch = await trapModal(type,src,ctx.target,usable.map(x=>({name:x.c.name,value:x})));
  }
  if(!ch) return null;
  P.st[ch.i]=null;
  log(`${P.name}は罠「${ch.c.name}」を発動！`);
  await flashTo('all',ch.c,'罠発動！',1000);
  toGY(ch.c); render();
  return {eff:ch.c.eff,val:ch.c.val,name:ch.c.name};
}
/* 罠を発動するか聞くモーダル（ホスト・ゲスト共通）。opts: [{name,value}] */
function trapModal(type,src,target,opts){
  const what = type==='attack' ? `「${src.name}」(ATK ${atkOf(src)})が${target?`「${target.name}」に`:'あなたに直接'}攻撃してきた！`
    : type==='summon' ? `相手が「${src.name}」を召喚した！` : `相手が魔法「${src.name}」を発動した！`;
  return modal(`<div class="mtitle">${what}</div>${bigHTML(src)}<div class="mtitle" style="margin-top:10px;font-size:14px">罠カードを発動する？</div>`,
    [...opts.map(o=>({label:`罠「${o.name}」を発動`,value:o.value,cls:'go'})),{label:'発動しない',value:null}], false);
}
function cpuTrap(usable,type,ctx){
  const by=e=>usable.find(x=>x.c.eff===e);
  if(type==='summon'){ return by('pitfall') || (atkOf(ctx.card)>=1500 ? by('aura') : null); }
  if(type==='spell'){
    const e=ctx.card.eff;
    const bad = ['destroyTop','bounce','eatST','overtime','draw'].includes(e) || (e==='wipe' && mons(1).length>=mons(0).length && mons(1).length>0);
    return bad ? by('counterSpell') : null;
  }
  if(type==='attack'){
    const A=atkOf(ctx.attacker), t=ctx.target;
    let hurt=false;
    if(!t) hurt = A>=800;
    else if(t.pos==='atk') hurt = A>=atkOf(t);
    else hurt = A>defOf(t);
    if(!hurt) return null;
    return by('killAttacker')||by('hatoCheck')||by('negateEnd')||by('negateHeal')||by('negate')||(t?by('escape'):null);
  }
  return null;
}

/* ---------- battle ---------- */
async function attack(pi, aSlot, tSlot){
  const me=G.p[pi], op=G.p[1-pi], opi=1-pi;
  const a=me.m[aSlot]; if(!a) return;
  a.atkUsed++;
  const t = tSlot>=0 ? op.m[tSlot] : null;
  log(`「${a.name}」の攻撃！ → ${t?`「${t.name}」`:'ダイレクトアタック'}`);
  await fxCard(a,'lunge',400);
  const tr = await trapCheck(opi,'attack',{attacker:a,aPi:pi,aSlot,target:t,tSlot});
  if(G.over) return;
  if(tr){
    switch(tr.eff){
      case 'negate': log('攻撃は無効になった'); break;
      case 'negateEnd': G.battleEnded=true; log('攻撃は無効になり、バトルフェイズが終了した'); break;
      case 'killAttacker': destroyM(pi,aSlot); log(`「${a.name}」は通報され、破壊された…`); break;
      case 'negateHeal': heal(opi,tr.val); log('攻撃は無効になった'); break;
      case 'escape': toHand(opi,tSlot); log(`「${t.name}」はにげた！（手札へ）`); break;
      case 'hatoCheck': log('ハトチェック、ヨシ！'); dmg(pi,tr.val); break;
    }
    render(); return;
  }
  const A=atkOf(a);
  if(!t){ dmg(opi,A); return; }
  await fxCard(t,'hit',400);
  if(t.pos==='atk'){
    const D=atkOf(t);
    if(A>D){ battleDestroy(opi,tSlot); dmg(opi,A-D); }
    else if(A<D){ battleDestroy(pi,aSlot); dmg(pi,D-A); }
    else { battleDestroy(opi,tSlot); battleDestroy(pi,aSlot); log('相打ち！'); }
  } else {
    const D=defOf(t);
    if(A>D){ battleDestroy(opi,tSlot); if(a.eff==='pierce') dmg(opi,A-D); }
    else if(A<D){ dmg(pi,D-A); log('守備力に阻まれた！'); }
    else log('互角。何も起きない');
  }
  render();
}

/* ---------- turn flow ---------- */
/* online: {names:[ホスト名,ゲスト名]} を渡すと通信対戦（p0=ホスト, p1=ゲスト, 先攻はランダム） */
function newGame(myIds,cpuIds,diff,mode,online=null){
  uidc=0;
  const names = online ? online.names : ['あなた','CPUバト'];
  G={p:[{name:names[0],lp:START_LP,deck:deckFromIds(myIds,0),hand:[],m:[null,null,null],st:[null,null,null],gy:[]},
        {name:names[1],lp:START_LP,deck:deckFromIds(cpuIds,1),hand:[],m:[null,null,null],st:[null,null,null],gy:[]}],
     turn:1,cur:0,phase:'main',ns:false,over:false,busy:false,sel:null,fx:{},log:[],battleEnded:false,
     diff,mode,online:!!online,gid:Date.now(),args:[myIds,cpuIds,diff,mode]};
  draw(0,5); draw(1,5);
  show('game');
  const first = online ? (Math.random()<0.5?0:1) : 0;
  if(online) log(`デュエル開始！ ${names[first]}の先攻・1ターン目は攻撃できない`);
  else log(`デュエル開始！（CPU：${DIFF[diff].label}）あなたの先攻・1ターン目は攻撃できない`);
  startTurn(first,true);
}
function startTurn(pi,first=false){
  G.cur=pi; G.phase='main'; G.ns=false; G.battleEnded=false;
  G.p[pi].m.forEach(c=>c&&(c.atkUsed=0));
  if(!first){ draw(pi,1); if(G.over) return; log(`ターン${G.turn}：${G.p[pi].name}のターン（ドロー）`); }
  render();
  if(pi===1 && !G.online) cpuTurn();
}
function endTurn(){
  if(G.over) return;
  for(const P of G.p) P.m.forEach(c=>c&&(c.tmp=0));
  G.turn++;
  startTurn(1-G.cur);
}
function toBattle(){ if(!myTurnIdle()||G.turn===1) return; act({t:'battle'}); }
function playerEnd(){ if(!myTurnIdle()) return; act({t:'end'}); }
function resultHTML(win,online){
  return `<div class="mtitle" style="font-size:28px;color:${win?'#f2b632':'#ff7b7b'}">${win?'WIN!! ぽっぽー！':'LOSE… ぽ…'}</div>
    <div style="text-align:center;color:#9aa3b8;font-size:13px">${win?'鳩たちが勝利を祝って首を振っている。':online?'相手のハトがドヤ顔で胸を張っている。':'CPUバトがドヤ顔で胸を張っている。'}</div>`;
}
function gameOver(winner){
  if(G.over) return; G.over=true; G.sel=null; render();
  setTimeout(async ()=>{
    const win=winner===0;
    if(G.online){
      if(isHost()) netSend({t:'over',win:winner===1});
      const v = await modal(resultHTML(win,true),[{label:'もう一度（同じ相手と）',value:'again',cls:'go'},{label:'やめてタイトルへ',value:'title'}],false);
      if(v==='again' && NET) netRematch(); else netLeave();
      return;
    }
    let reward='', btns;
    if(G.mode==='pack'){
      const n=win?2:1;
      if(win) SAVE.wins++; else SAVE.losses++;
      SAVE.pending=(SAVE.pending||0)+n; store();
      reward=`<div style="text-align:center;margin-top:12px;font-weight:800">報酬：パック ×${n}</div><div style="text-align:center;color:#9aa3b8;font-size:12px">通算 ${SAVE.wins}勝${SAVE.losses}敗（勝つほどCPUのデッキも強くなる）</div>`;
      btns=[{label:'パックを開ける',value:'packs',cls:'go'},{label:'タイトルへ',value:'title'}];
    } else {
      btns=[{label:'同じ難易度でもう一度',value:'again',cls:'go'},{label:'難易度を変える',value:'diff'},{label:'タイトルへ',value:'title'}];
    }
    const v = await modal(resultHTML(win,false)+reward, btns, false);
    if(v==='again') newGame(randomDeckIds('normal'),randomDeckIds(G.diff),G.diff,'casual');
    else if(v==='diff') casualStart();
    else if(v==='packs') openPending();
    else { show('title'); refreshTitle(); }
  },900);
}

/* ---------- player input ---------- */
function handPlayable(c){
  if(!myTurnIdle() || G.phase!=='main') return false;
  if(c.kind==='monster'){ if(G.ns) return false; const n=tribNeed(c); return n? mons(0).length>=n : emptyM(0)>=0; }
  if(c.kind==='spell') return canPlaySpell(0,c);
  return emptyST(0)>=0;
}
async function clickHand(i){
  if(!G||G.sel) return;
  const c=G.p[0].hand[i]; if(!c) return;
  const btns=[];
  if(handPlayable(c)){
    if(c.kind==='monster'){
      const n=tribNeed(c);
      btns.push({label:`攻撃表示で召喚${n?`（${n}体リリース）`:''}`,value:'atk',cls:'go'},{label:'守備表示で召喚',value:'def'});
    } else if(c.kind==='spell') btns.push({label:'発動する',value:'spell',cls:'go'});
    else btns.push({label:'セットする',value:'set',cls:'go'});
  } else if(c.kind==='monster' && myTurnIdle() && G.phase==='main'){
    btns.push({label:G.ns?'（召喚はこのターン済み）':`（リリースが${tribNeed(c)}体必要）`,value:null});
  }
  btns.push({label:'閉じる',value:null});
  const v=await modal(bigHTML(c),btns);
  if(!v || !myTurnIdle()) return;
  if(v==='atk'||v==='def'){
    const n=tribNeed(c), tribs=[];
    for(let k=0;k<n;k++){
      const keys=mons(0).filter(x=>!tribs.includes(x.i)).map(x=>`0-m-${x.i}`);
      const s=await pick(`リリースするモンスターを選択（${k+1}/${n}）`,keys);
      if(s==null) return;
      tribs.push(s.i);
    }
    await act({t:'summon',uid:c.uid,pos:v,tribs});
  } else if(v==='spell'){
    let target=null; const need=spellNeeds(c);
    if(need){
      const keys = need==='own'? mons(0).map(x=>`0-m-${x.i}`) : need==='oppM'? mons(1).map(x=>`1-m-${x.i}`) : G.p[1].st.map((x,i)=>x?`1-st-${i}`:null).filter(Boolean);
      const s=await pick(need==='own'?'対象の自分モンスターを選択':need==='oppM'?'対象の相手モンスターを選択':'食べる伏せカードを選択',keys);
      if(s==null) return;
      target=s.i;
    }
    await act({t:'spell',uid:c.uid,target});
  } else if(v==='set'){ await act({t:'set',uid:c.uid}); }
}

/* ---------- actions: 自分の操作はすべてここを通る ---------- */
// オフライン・ホスト：その場で実行。ゲスト：ホストに送って、結果の盤面が届くのを待つ
async function act(a){
  if(isGuest()){ NET.wait=true; render(); netSend({t:'act',a}); return; }
  await execAction(0,a);
}
// 進行役（オフライン or ホスト）だけが呼ぶ。pi=操作したプレイヤー。ゲストからの不正な操作はここで弾く
async function execAction(pi,a){
  if(!G || G.over || G.cur!==pi || G.busy || !a) return;
  const P=G.p[pi], op=1-pi;
  if(a.t==='end'){ endTurn(); return; }
  if(a.t==='battle'){ if(G.phase==='main' && G.turn>1){ G.phase='battle'; log('バトルフェイズ：光っているモンスターをタップして攻撃'); } else render(); return; }
  const handC = P.hand.find(x=>x.uid===a.uid);
  const okI = v=>Number.isInteger(v) && v>=0 && v<3;
  if(('slot' in a && !okI(a.slot)) || (a.target!=null && a.target!==-1 && !okI(a.target))) return;
  if(a.tribs!=null && !(Array.isArray(a.tribs) && a.tribs.every(okI))) return;
  G.busy=true; render();
  try{
    switch(a.t){
      case 'summon': {
        const c=handC; if(!c || c.kind!=='monster' || G.phase!=='main' || G.ns) break;
        if(a.pos!=='atk' && a.pos!=='def') break;
        const n=tribNeed(c), tribs=[...new Set(Array.isArray(a.tribs)?a.tribs:[])].filter(s=>P.m[s]);
        if(tribs.length!==n || (!n && emptyM(pi)<0)) break;
        await summon(pi,P.hand.indexOf(c),a.pos,tribs); break;
      }
      case 'spell': {
        const c=handC; if(!c || c.kind!=='spell' || G.phase!=='main' || !canPlaySpell(pi,c)) break;
        const need=spellNeeds(c), t=a.target;
        if(need==='own' && !P.m[t]) break;
        if(need==='oppM' && !G.p[op].m[t]) break;
        if(need==='oppST' && !G.p[op].st[t]) break;
        await playSpell(pi,c,need?t:null); break;
      }
      case 'set': {
        const c=handC; if(!c || c.kind!=='trap' || G.phase!=='main' || emptyST(pi)<0) break;
        setTrap(pi,c); break;
      }
      case 'pos': {
        const c=P.m[a.slot]; if(!c || G.phase!=='main' || c.sumT===G.turn || c.posT===G.turn) break;
        c.pos=c.pos==='atk'?'def':'atk'; c.posT=G.turn; log(`「${c.name}」を${c.pos==='atk'?'攻撃':'守備'}表示に変更`); break;
      }
      case 'attack': {
        const c=P.m[a.slot]; if(!c || !canAttack(pi,c)) break;
        const t=a.target;
        if(t===-1){ if(mons(op).length && c.eff!=='direct') break; }
        else if(!G.p[op].m[t]) break;
        await attack(pi,a.slot,t); break;
      }
    }
  } finally { G.busy=false; render(); }
}
async function clickSlot(pi,zone,i){
  if(!G) return;
  const key=`${pi}-${zone}-${i}`;
  if(G.sel){ if(G.sel.keys.has(key)) selDone({pi,zone,i}); return; }
  const c=G.p[pi][zone][i]; if(!c) return;
  if(pi===1 && zone==='st'){ await modal(`<div class="mtitle">伏せカード</div><div style="display:flex;justify-content:center">${cardHTML(c,{back:1})}</div><div style="text-align:center;color:#9aa3b8;font-size:12px;margin-top:8px">何かを企んでいる…</div>`,[{label:'閉じる',value:null}]); return; }
  const btns=[];
  if(pi===0 && zone==='m' && myTurnIdle()){
    if(G.phase==='main' && c.sumT!==G.turn && c.posT!==G.turn) btns.push({label:c.pos==='atk'?'守備表示にする':'攻撃表示にする',value:'pos'});
    if(canAttack(0,c)) btns.push({label:'攻撃する！',value:'attack',cls:'red'});
  }
  btns.push({label:'閉じる',value:null});
  let extra = '';
  if(zone==='m') extra = `<div style="text-align:center;color:#9aa3b8;font-size:12px;margin-top:8px">${c.pos==='atk'?'攻撃表示':'守備表示'}${c.tmp?`／このターンATK+${c.tmp}`:''}</div>`;
  if(pi===0 && zone==='st') extra = `<div style="text-align:center;color:#9aa3b8;font-size:12px;margin-top:8px">${c.setT<G.turn?'条件を満たすと発動するか聞かれます':'伏せたターンは発動できません'}</div>`;
  const v=await modal(bigHTML(c)+extra,btns);
  if(!myTurnIdle()) return;
  if(v==='pos') await act({t:'pos',slot:i});
  if(v==='attack') await playerAttack(i);
}
async function playerAttack(slot){
  const c=G.p[0].m[slot];
  const opp=mons(1);
  const keys=opp.map(x=>`1-m-${x.i}`);
  const extras=[];
  if(!opp.length || c.eff==='direct') extras.push({label:'ダイレクトアタック',value:'direct'});
  const s=await pick(opp.length?'攻撃対象を選択':'相手フィールドは空っぽ！',keys,extras);
  if(s==null) return;
  await act({t:'attack',slot,target:s==='direct'?-1:s.i});
}

/* ---------- CPU ---------- */
async function cpuTurn(){
  G.busy=true; render();
  await sleep(800);
  if(G.over) return;
  await cpuSpells('pre'); if(G.over) return;
  await cpuSummon(); if(G.over) return;
  await cpuSpells('post'); if(G.over) return;
  for(const c of G.p[1].hand.filter(c=>c.kind==='trap')){ if(emptyST(1)<0) break; setTrap(1,c); await sleep(450); }
  // position changes
  const oppBest = Math.max(0,...mons(0).map(x=>x.c.pos==='atk'?atkOf(x.c):defOf(x.c)));
  for(const x of mons(1)){
    const c=x.c; if(c.sumT===G.turn) continue;
    if(c.pos==='def' && atkOf(c)>oppBest){ c.pos='atk'; c.posT=G.turn; log(`CPUは「${c.name}」を攻撃表示に変更`); await sleep(400); }
    else if(c.pos==='atk' && mons(0).some(y=>y.c.pos==='atk'&&atkOf(y.c)>atkOf(c)) && defOf(c)>atkOf(c) && !mons(0).some(y=>y.c.pos==='atk'&&atkOf(y.c)<atkOf(c))){ c.pos='def'; c.posT=G.turn; log(`CPUは「${c.name}」を守備表示に変更`); await sleep(400); }
  }
  if(G.turn>1 && !G.over){
    G.phase='battle'; log('CPUのバトルフェイズ'); await sleep(500);
    await cpuSpells('battle');
    await cpuBattle();
  }
  if(G.over) return;
  await sleep(600);
  G.busy=false;
  endTurn();
}
function cpuSpellTarget(c,phase){
  const me=1, op=0;
  const myBest=Math.max(0,...mons(me).map(x=>atkOf(x.c)));
  const opM=mons(op);
  const oppBest=Math.max(0,...opM.map(x=>atkOf(x.c)));
  const P=G.p[me];
  if(!canPlaySpell(me,c)) return false;
  if(phase==='pre'){
    switch(c.eff){
      case 'draw':case 'drawheal':case 'drawheal2': return null;
      case 'overtime': return P.lp>2200 ? null : false;
      case 'heal': return P.lp<=3000 ? null : false;
      case 'destroyTop': return (oppBest>=myBest || oppBest>=1600) ? null : false;
      case 'bounce': { const t=opM.sort((a,b)=>(b.c.level*1000+atkOf(b.c))-(a.c.level*1000+atkOf(a.c)))[0]; return (t.c.level>=5||atkOf(t.c)>myBest) ? t.i : false; }
      case 'wipe': { const s0=opM.reduce((s,x)=>s+atkOf(x.c),0), s1=mons(me).reduce((s,x)=>s+atkOf(x.c),0); return (opM.length>=2 && s0>s1+1000) ? null : false; }
      case 'eatST': { const ids=G.p[op].st.map((x,i)=>x?i:-1).filter(i=>i>=0); return ids[Math.random()*ids.length|0]; }
    }
    return false;
  }
  if(phase==='post'){
    if(c.eff==='equip'||c.eff==='equipheal'){ const t=mons(me).sort((a,b)=>atkOf(b.c)-atkOf(a.c))[0]; return t.i; }
    return false;
  }
  if(phase==='battle'){
    const atk=mons(me).filter(x=>canAttack(me,x.c));
    if(!atk.length) return false;
    if(c.eff==='tmp'){ return atk.sort((a,b)=>atkOf(b.c)-atkOf(a.c))[0].i; }
    if(c.eff==='tmpAll') return atk.length>=2 ? null : false;
    return false;
  }
  return false;
}
async function cpuSpells(phase){
  let acted=true, guard=0;
  while(acted && !G.over && guard++<10){
    acted=false;
    for(const c of [...G.p[1].hand]){
      if(c.kind!=='spell') continue;
      const t=cpuSpellTarget(c,phase);
      if(t===false) continue;
      await sleep(450);
      await playSpell(1,c,t);
      acted=true; break;
    }
  }
}
async function cpuSummon(){
  if(G.ns) return;
  const P=G.p[1];
  const own=mons(1).sort((a,b)=>atkOf(a.c)-atkOf(b.c));
  let best=null, bestV=-1, bestTr=[];
  for(const c of P.hand){
    if(c.kind!=='monster') continue;
    const n=tribNeed(c);
    const v=Math.max(c.atk,c.def*0.9);
    if(n===0){ if(emptyM(1)<0) continue; if(v>bestV){best=c;bestV=v;bestTr=[];} }
    else{
      if(own.length<n) continue;
      const tr=own.slice(0,n);
      const trMax=Math.max(...tr.map(x=>atkOf(x.c)));
      if(c.atk < trMax+500) continue;
      if(v+300>bestV){best=c;bestV=v+300;bestTr=tr.map(x=>x.i);}
    }
  }
  if(!best) return;
  const oppBest=Math.max(0,...mons(0).filter(x=>x.c.pos==='atk').map(x=>atkOf(x.c)));
  let pos='atk';
  if(mons(0).length && best.atk<oppBest && best.def>best.atk) pos='def';
  if(mons(0).length && best.atk<oppBest-300 && best.def>=oppBest) pos='def';
  await sleep(400);
  await summon(1,P.hand.indexOf(best),pos,bestTr);
}
async function cpuBattle(){
  for(let loop=0;loop<8 && !G.over && !G.battleEnded;loop++){
    const atks=mons(1).filter(x=>canAttack(1,x.c)).sort((a,b)=>atkOf(b.c)-atkOf(a.c));
    let did=false;
    for(const x of atks){
      if(G.over||G.battleEnded) break;
      if(G.p[1].m[x.i]!==x.c || !canAttack(1,x.c)) continue;
      const A=atkOf(x.c);
      const opp=mons(0);
      let tgt=null;
      if(!opp.length || x.c.eff==='direct') tgt=-1;
      else{
        const killA=opp.filter(y=>y.c.pos==='atk' && atkOf(y.c)<A).sort((a,b)=>atkOf(b.c)-atkOf(a.c));
        const killD=opp.filter(y=>y.c.pos==='def' && defOf(y.c)<A).sort((a,b)=>defOf(b.c)-defOf(a.c));
        if(killA.length) tgt=killA[0].i; else if(killD.length) tgt=killD[0].i;
      }
      if(tgt===null){ x.c.atkUsed=maxAtk(x.c); continue; }
      await sleep(500);
      await attack(1,x.i,tgt);
      did=true;
      break;
    }
    if(!did) break;
  }
  render();
}

/* ---------- misc screens ---------- */
function showGY(pi){
  const P=G.p[pi];
  modal(`<div class="mtitle">${P.name}の墓地（${P.gy.length}）</div><div class="loglist">${P.gy.map(c=>'・'+c.name).join('<br>')||'まだ何もない'}</div>`,[{label:'閉じる',value:null}]);
}
function showLog(){
  modal(`<div class="mtitle">デュエルログ</div><div class="loglist">${G.log.slice(-40).reverse().join('<br>')}</div>`,[{label:'閉じる',value:null}]);
}
function showRules(){
  modal(`<div class="mtitle">ルール</div><div class="rules">
  <h4>勝利条件</h4>相手のLP（4000）を0にするか、相手がドローできなくなったら勝ち。
  <h4>ターンの流れ</h4>ドロー → メイン（召喚・魔法・罠セット・表示形式変更）→ バトル → 終了。先攻1ターン目は攻撃できない。
  <h4>召喚</h4>1ターンに1回。★5・6は1体、★7以上は2体リリースが必要。フィールドはモンスター3枠・魔法罠3枠。
  <h4>バトル</h4>攻撃表示同士：ATKが低い方が破壊され、差分がダメージ。守備表示への攻撃：ATKがDEFを上回れば破壊（ダメージなし）、下回れば差分を自分が受ける。相手にモンスターがいなければダイレクトアタック。
  <h4>魔法・罠</h4>魔法は手札から即発動。罠は伏せて、次の相手ターン以降に条件を満たすと発動するか聞かれます。
  </div>`,[{label:'わかった',value:null}]);
}
let gfilter='all';
function openGallery(){ show('gallery'); drawGallery(); }
function drawGallery(){
  const tabs=[['all','ぜんぶ'],['monster','モンスター'],['spell','魔法'],['trap','罠']];
  $('#gtabs').innerHTML=tabs.map(([k,l])=>`<button class="tab ${gfilter===k?'on':''}" onclick="gfilter='${k}';drawGallery()">${l}</button>`).join('');
  const list=DB.filter(c=>gfilter==='all'||c.kind===gfilter);
  $('#ggrid').innerHTML=list.map(c=>`<div onclick="modal(bigHTML(byId['${c.id}']),[{label:'閉じる',value:null}])">${cardHTML(c,{rar:1})}</div>`).join('');
}
/* ---------- casual ---------- */
async function chooseDiff(title){
  return modal(`<div class="mtitle">${title}</div><div class="pksub" style="text-align:center">CPUの強さを選んでね</div>`,
    [...Object.entries(DIFF).map(([k,d])=>({label:`${d.label}<small>${d.desc}</small>`,value:k,cls:k==='normal'?'go':''})),{label:'やめる',value:null}]);
}
async function casualStart(){
  const d=await chooseDiff('カジュアルデュエル');
  if(!d) return;
  newGame(randomDeckIds('normal'),randomDeckIds(d),d,'casual');
}
function refreshTitle(){
  const el=$('#packinfo');
  el.textContent = SAVE.coll.length ? `コレクション ${SAVE.coll.length}枚／${SAVE.wins}勝${SAVE.losses}敗${SAVE.pending?`／未開封パック ${SAVE.pending}`:''}` : 'パックを10個開けてデッキを組もう';
}

/* ---------- pack mode ---------- */
let PK=null;
function packModeStart(){
  if(SAVE.pending) return openPending();
  if(SAVE.coll.length) return openBuilder();
  SAVE={coll:[],deck:[],wins:0,losses:0,pending:10}; store();
  openPending();
}
function openPending(){
  PK={left:SAVE.pending||0,last:null,all:[]};
  show('packs'); drawPacks();
}
function drawPacks(){
  const el=$('#packs');
  const face=byId[shuffle(POOL.UC.slice())[0]];
  if(PK.left<=0){
    el.innerHTML=`<div class="pkhead">開封完了！</div><div class="pksub">今回 ${PK.all.length}枚ゲット／コレクション ${SAVE.coll.length}枚</div>
      <div class="reveal">${PK.all.filter(id=>byId[id].rar==='UR'||byId[id].rar==='R').map(id=>cardHTML(byId[id],{rar:1,extra:'g'+byId[id].rar})).join('')||'<div class="pksub">（レア無し…ぽ…）</div>'}</div>
      <div class="pkbtns"><button class="tbtn main" onclick="openBuilder()">デッキ構築へ</button></div>`;
    return;
  }
  el.innerHTML=`<div class="pkhead">ぽっぽデュエル 第1弾</div><div class="pksub">のこり ${PK.left} パック（1パック5枚：モンスター3・魔法罠1・R以上1）</div>
    <div class="pack" id="thepack" onclick="tearPack()"><div class="pt">POPPO DUEL</div><div class="pi"><img src="${face.img}"></div><div class="pn">TAP TO OPEN</div></div>
    <div class="pkbtns">${PK.left>1?`<button class="tbtn" onclick="openAll()">残り全部まとめて開ける</button>`:''}</div>`;
}
let tearing=false;
async function tearPack(){
  if(tearing) return; tearing=true;
  $('#thepack').classList.add('tear');
  await sleep(450);
  const ids=openPackIds();
  SAVE.coll.push(...ids); PK.all.push(...ids); PK.left--; SAVE.pending=PK.left; store();
  $('#packs').innerHTML=`<div class="pkhead">${ids.some(id=>byId[id].rar==='UR')?'✨ ULTRA RARE！ ✨':ids.some(id=>byId[id].rar==='R')?'レアが出た！':'開封！'}</div>
    <div class="pksub">のこり ${PK.left} パック</div>
    <div class="reveal">${ids.map((id,i)=>`<div onclick="peek('${id}')" style="animation-delay:${i*.18}s" class="cw">${cardHTML(byId[id],{rar:1,extra:'in '+(byId[id].rar==='UR'||byId[id].rar==='R'?'g'+byId[id].rar:'')}).replace('class="card','style="animation-delay:'+(i*.22)+'s" class="card')}</div>`).join('')}</div>
    <div class="pkbtns"><button class="tbtn main" onclick="drawPacks()">${PK.left>0?'次のパック':'結果を見る'}</button></div>`;
  tearing=false;
}
function openAll(){
  while(PK.left>0){const ids=openPackIds(); SAVE.coll.push(...ids); PK.all.push(...ids); PK.left--;}
  SAVE.pending=0; store(); drawPacks();
}
function peek(id){modal(bigHTML(byId[id]),[{label:'閉じる',value:null}])}

/* ---------- builder ---------- */
let bfilter='all';
function openBuilder(){
  SAVE.deck=(SAVE.deck||[]).filter(i=>i<SAVE.coll.length);
  if(!SAVE.deck.length) SAVE.deck=autoBuildIdx(SAVE.coll);
  store(); show('builder'); drawBuilder();
}
function sortKey(c){return c.kind==='monster'?(10-c.level)*10000+(5000-c.atk):c.kind==='spell'?200000:300000}
function drawBuilder(){
  const inD=new Set(SAVE.deck);
  const n=SAVE.deck.length, ok=n>=20&&n<=30;
  const cnt={monster:0,spell:0,trap:0}; SAVE.deck.forEach(i=>cnt[byId[SAVE.coll[i]].kind]++);
  $('#dcount').className='dcount '+(ok?'ok':'ng');
  $('#dcount').textContent=`デッキ ${n}/30`;
  $('#dbreak').textContent=`モンスター${cnt.monster}・魔法${cnt.spell}・罠${cnt.trap}${n<20?'（あと'+(20-n)+'枚以上）':''}`;
  const tabs=[['all','ぜんぶ'],['in','デッキ'],['monster','モンスター'],['spell','魔法'],['trap','罠']];
  $('#btabs').innerHTML=tabs.map(([k,l])=>`<button class="tab ${bfilter===k?'on':''}" onclick="bfilter='${k}';drawBuilder()">${l}</button>`).join('');
  const list=SAVE.coll.map((id,i)=>({i,c:byId[id]}))
    .filter(x=>bfilter==='all'||(bfilter==='in'?inD.has(x.i):x.c.kind===bfilter))
    .sort((a,b)=>sortKey(a.c)-sortKey(b.c)||a.c.id.localeCompare(b.c.id));
  $('#bgrid').innerHTML=list.map(x=>`<div class="bitem ${inD.has(x.i)?'':'out'}" onclick="toggleDeck(${x.i})">
     <button class="info" onclick="event.stopPropagation();peek('${x.c.id}')">i</button>
     ${cardHTML(x.c,{rar:1})}${inD.has(x.i)?'<div class="inb">IN</div>':''}</div>`).join('');
  $('#bduel').disabled=!ok; $('#bduel').style.opacity=ok?1:.4;
}
function toggleDeck(i){
  const k=SAVE.deck.indexOf(i);
  if(k>=0) SAVE.deck.splice(k,1);
  else { if(SAVE.deck.length>=30) return; SAVE.deck.push(i); }
  store(); drawBuilder();
}
function autoDeck(){SAVE.deck=autoBuildIdx(SAVE.coll); store(); drawBuilder();}
function clearDeck(){SAVE.deck=[]; store(); drawBuilder();}
async function resetCollection(){
  const v=await modal(`<div class="mtitle">コレクションを全部捨てる？</div><div class="pksub" style="text-align:center">戦績もリセットされ、新しく10パックから始まります</div>`,[{label:'捨てて最初から',value:1,cls:'red'},{label:'やめる',value:null}]);
  if(!v) return;
  SAVE={coll:[],deck:[],wins:0,losses:0,pending:10}; store(); openPending();
}
async function packDuel(){
  const n=SAVE.deck.length; if(n<20||n>30) return;
  const d=await chooseDiff('パックデュエル');
  if(!d) return;
  // CPU opens its own packs; grows with your wins
  const np=DIFF[d].packs+Math.min(SAVE.wins,6)*2;
  let cpu=[]; for(let k=0;k<np;k++) cpu.push(...openPackIds());
  const cpuDeck=autoBuildIdx(cpu,Math.max(24,Math.min(30,n))).map(i=>cpu[i]);
  newGame(SAVE.deck.map(i=>SAVE.coll[i]),cpuDeck,d,'pack');
}

(function initTitle(){
  refreshTitle();
  const picks=['5336_09','5342_22','5341_21','5335_26','5340_20'].map(id=>byId[id]).filter(Boolean);
  $('#fan').innerHTML=picks.map((c,i)=>{const r=(i-2)*13, x=(i-2)*34;
    return `<div class="card ${frame(c)}" style="transform:translateX(calc(-50% + ${x}px)) rotate(${r}deg)"><img src="${c.img}"><div class="bar">${c.name}</div></div>`}).join('');
})();
