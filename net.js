/* ===== 通信対戦（PeerJS / WebRTC） =====
 * ホスト（部屋を作った側）がゲームを進行する。p0=ホスト, p1=ゲスト。
 * ゲスト → ホスト : hello（名前・デッキ）, act（操作）, trapAns（まちぶせしごとを使うか）
 * ホスト → ゲスト : state（ゲスト視点の盤面）, flash / float（演出）, trap（まちぶせしごとの確認）, over（勝敗）
 * 伏せカード・手札・山札の中身は相手に送らない。
 */
const NET_PREFIX = 'poppoduel-v1-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
let lobbyDeckKind = 'random';

function escName(s){ return String(s||'').replace(/[<>&"'`]/g,'').trim().slice(0,10); }
function myName(){ try{ return escName(localStorage.getItem('poppo_name')) || ''; }catch(e){ return ''; } }

/* ---------- lobby ---------- */
function onlineOpen(){
  if(typeof Peer==='undefined'){ modal('<div class="mtitle">通信ライブラリを読み込めませんでした</div><div class="pksub" style="text-align:center">インターネットにつながっているか確認してね</div>',[{label:'閉じる',value:null}]); return; }
  show('online'); drawLobby();
}
function packDeckOK(){ const n=(SAVE.deck||[]).length; return n>=20 && n<=30; }
function drawLobby(status=''){
  if(lobbyDeckKind==='pack' && !packDeckOK()) lobbyDeckKind='random';
  const deckSel = lobbyDeckKind;
  $('#olobby').innerHTML = `
    <label class="olabel">なまえ</label>
    <input id="oname" class="oinput" maxlength="10" placeholder="ハト" value="${myName()}">
    <label class="olabel">使うデッキ</label>
    <div class="tabs">
      <button class="tab ${deckSel==='random'?'on':''}" onclick="lobbyDeck('random')">おまかせデッキ</button>
      <button class="tab ${deckSel==='pack'?'on':''}" ${packDeckOK()?'':'disabled style="opacity:.4"'} onclick="lobbyDeck('pack')">パックで組んだデッキ</button>
    </div>
    <button class="tbtn main" onclick="netCreate()">部屋を作る</button>
    <div class="odiv">または</div>
    <input id="ocode" class="oinput code" maxlength="4" placeholder="部屋コード" autocapitalize="characters" autocomplete="off">
    <button class="tbtn" onclick="netJoin()">部屋に入る</button>
    <div class="ostatus" id="ostatus">${status}</div>`;
}
function lobbyDeck(k){ if(k==='pack' && !packDeckOK()) return; lobbyDeckKind=k;
  document.querySelectorAll('#olobby .tab').forEach((b,i)=>b.classList.toggle('on',(i===0)===(k==='random'))); }
function lobbyName(){
  const n = escName($('#oname') && $('#oname').value);
  try{ localStorage.setItem('poppo_name',n); }catch(e){}
  return n;
}
function lobbyDeckIds(){ return lobbyDeckKind==='pack' && packDeckOK() ? SAVE.deck.map(i=>SAVE.coll[i]) : randomDeckIds('normal'); }
function setStatus(h){ const el=$('#ostatus'); if(el) el.innerHTML=h; }
function genCode(){ let s=''; for(let i=0;i<4;i++) s+=CODE_CHARS[Math.random()*CODE_CHARS.length|0]; return s; }

/* ---------- connection ---------- */
function netCreate(){
  netCleanup();
  const code=genCode();
  const peer=new Peer(NET_PREFIX+code);
  NET={role:'host',peer,code,conn:null,name:lobbyName()||'ハトA',deckKind:lobbyDeckKind,wait:false};
  setStatus('部屋を準備中…');
  peer.on('open',()=>setStatus(`部屋コード<div class="ocode">${code}</div>このコードを相手に伝えてね。相手が入るのを待っています…<br><button class="btn" style="margin-top:10px" onclick="netCleanup();drawLobby()">部屋を閉じる</button>`));
  peer.on('connection',conn=>{
    if(!NET || NET.peer!==peer || NET.conn){ conn.on('open',()=>conn.close()); return; }
    NET.conn=conn; netWire(conn);
    setStatus('相手が見つかったぽ！');
  });
  peer.on('error',e=>{
    if(!NET || NET.peer!==peer) return;
    if(e.type==='unavailable-id'){ netCreate(); return; }   // コードがかぶったら作り直す
    netFail(e);
  });
}
function netJoin(){
  const code=String($('#ocode').value||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
  if(code.length!==4){ setStatus('4文字の部屋コードを入れてね'); return; }
  netCleanup();
  const peer=new Peer();
  NET={role:'guest',peer,conn:null,name:lobbyName()||'ハトB',deckKind:lobbyDeckKind,wait:false};
  setStatus('接続中…');
  peer.on('open',()=>{
    const conn=peer.connect(NET_PREFIX+code,{reliable:true});
    NET.conn=conn; netWire(conn);
    conn.on('open',()=>{ setStatus('つながったぽ！ 対戦の準備中…'); netSend({t:'hello',name:NET.name,deck:lobbyDeckIds()}); });
  });
  peer.on('error',e=>{
    if(!NET || NET.peer!==peer) return;
    if(e.type==='peer-unavailable'){ setStatus('その部屋は見つからなかったぽ。コードを確認してね'); netCleanup(); return; }
    netFail(e);
  });
}
function netWire(conn){
  conn.on('data',d=>{ try{ netRecv(d); }catch(e){ console.error(e); } });
  conn.on('close',()=>netLost(conn));
  conn.on('error',()=>netLost(conn));
}
function netSend(msg){ if(NET && NET.conn && NET.conn.open) NET.conn.send(msg); }
function netFail(e){ setStatus(`通信エラー（${e.type||e}）。もう一度試してね`); netCleanup(); }
function netCleanup(){
  if(!NET) return;
  const n=NET; NET=null;
  if(n.trapRes) n.trapRes(null);
  try{ n.conn && n.conn.close(); }catch(e){}
  try{ n.peer && n.peer.destroy(); }catch(e){}
}
function netLost(conn){
  if(!NET || NET.conn!==conn) return;
  netCleanup();
  if(G && G.online){
    G.over=true;
    modal('<div class="mtitle">相手との接続が切れたぽ…</div>',[{label:'タイトルへ',value:null}],false).then(()=>{ show('title'); refreshTitle(); });
  } else drawLobby('相手との接続が切れたぽ');
}
function netLeave(){ netCleanup(); if(G) G.over=true; show('title'); refreshTitle(); }

/* ---------- messages ---------- */
function netRecv(m){
  if(!m || typeof m!=='object' || !NET) return;
  if(NET.role==='host'){
    switch(m.t){
      case 'hello': {
        NET.guestName = escName(m.name) || 'ハトB';
        const ok = Array.isArray(m.deck) && m.deck.length>=20 && m.deck.length<=30 && m.deck.every(id=>typeof id==='string' && byId[id]);
        NET.guestDeck = ok ? m.deck : randomDeckIds('normal');
        NET.hostDeck = NET.deckKind==='pack' && packDeckOK() ? SAVE.deck.map(i=>SAVE.coll[i]) : null;
        netRematch();
        break;
      }
      case 'act': if(G && G.online) execAction(1,m.a).then(()=>render()); break;
      case 'trapAns': if(NET.trapRes){ const r=NET.trapRes; NET.trapRes=null; r(m.i); } break;
    }
  } else {
    switch(m.t){
      case 'state': applyState(m.v); break;
      case 'flash': { const c=findCard(m.uid)||byId[m.id]; if(c) flash(c,String(m.label),m.ms); break; }
      case 'float': floatNum(m.pi,String(m.txt),String(m.color)); break;
      case 'trap': guestTrap(m); break;
      case 'over': if(G) G.over=true;
        modal(resultHTML(!!m.win,true)+'<div class="pksub" style="text-align:center;margin-top:10px">ホストが「もう一度」を選ぶと再戦が始まるぽ</div>',
          [{label:'やめてタイトルへ',value:'title'}],false).then(v=>{ if(v==='title') netLeave(); });
        break;
    }
  }
}
// ホスト：新しいデュエルを始める（初回・再戦）
function netRematch(){
  if(!NET || NET.role!=='host' || !NET.guestDeck) return;
  const hostDeck = NET.hostDeck || randomDeckIds('normal');
  newGame(hostDeck, NET.guestDeck, 'normal', 'online', {names:[NET.name, NET.guestName]});
}
// ホスト：まちぶせしごとを使うかゲストに聞く
function netAskTrap(usable,type,ctx){
  return new Promise(res=>{
    if(!NET || !NET.conn){ res(null); return; }
    NET.trapRes = i => res(i==null ? null : usable.find(x=>x.i===i) || null);
    const src = type==='attack'?ctx.attacker:ctx.card;
    netSend({t:'trap',type,src:src.uid,srcId:src.id,tgt:ctx.target?ctx.target.uid:null,opts:usable.map(x=>({i:x.i,name:x.c.name,cost:costLabel(x.c)}))});
  });
}
// ゲスト：まちぶせしごとの確認モーダルを出して返事する
async function guestTrap(m){
  const src = findCard(m.src) || byId[m.srcId];
  const tgt = m.tgt!=null ? findCard(m.tgt) : null;
  if(!src) { netSend({t:'trapAns',i:null}); return; }
  const v = await trapModal(m.type, src, tgt, (m.opts||[]).map(o=>({name:escName(o.name)||'まちぶせしごと',cost:escName(o.cost),value:o.i})));
  netSend({t:'trapAns',i:v==null?null:v});
}

/* ---------- 盤面の送受信 ---------- */
// ホスト側：ゲスト視点（ゲスト=0, ホスト=1）に入れ替え、隠す情報を抜いた盤面を作る
function cardView(c,hide){
  if(!c) return null;
  if(hide) return {h:1,uid:c.uid,owner:1-c.owner};
  return {id:c.id,uid:c.uid,owner:1-c.owner,atkMod:c.atkMod,hpMod:c.hpMod,dmg:c.dmg,tmp:c.tmp,sumT:c.sumT,atkUsed:c.atkUsed,guardT:c.guardT,setT:c.setT,faceUp:!!c.faceUp};
}
function viewForGuest(){
  const pv=(P,own)=>({name:P.name,lp:P.lp,gohan:P.gohan,oyatsu:P.oyatsu,deckN:P.deck.length,
    hand: own ? P.hand.map(c=>cardView(c)) : P.hand.length,
    m:P.m.map(c=>cardView(c)), st:P.st.map(c=>cardView(c,!own && !(c && c.faceUp))), gy:P.gy.map(c=>cardView(c))});
  return {gid:G.gid, p:[pv(G.p[1],true),pv(G.p[0],false)], turn:G.turn, cur:1-G.cur, phase:G.phase, ns:G.ns,
    over:G.over, busy:G.busy, fx:G.fx, log:G.log.slice(-40), battleEnded:G.battleEnded};
}
function netSchedule(){
  if(!NET || NET.queued) return;
  NET.queued=true;
  queueMicrotask(()=>{ if(!NET) return; NET.queued=false; if(G && G.online) netSend({t:'state',v:viewForGuest()}); });
}
// ゲスト側：届いた盤面からGを組み立てる
function cardFrom(v){
  if(!v) return null;
  if(v.h) return {hidden:1,uid:v.uid,owner:v.owner,kind:'hidden'};
  const d=byId[v.id]; if(!d) return null;
  return Object.assign({...d},v,{id:d.id});
}
function applyState(v){
  if(!v || !Array.isArray(v.p)) return;
  const newGameStarted = !G || !G.online || G.gid!==v.gid;
  const keepSel = newGameStarted ? null : G.sel;
  const pl = P=>({name:escName(P.name), lp:+P.lp||0, gohan:+P.gohan||0, oyatsu:+P.oyatsu||0, deck:{length:+P.deckN||0},
    hand: Array.isArray(P.hand) ? P.hand.map(cardFrom).filter(Boolean) : Array.from({length:Math.min(+P.hand||0,60)},()=>({hidden:1})),
    m:(P.m||[]).map(cardFrom), st:(P.st||[]).map(cardFrom), gy:(P.gy||[]).map(cardFrom).filter(Boolean)});
  G={p:v.p.map(pl), turn:v.turn, cur:v.cur, phase:v.phase, ns:!!v.ns, over:!!v.over, busy:!!v.busy,
     fx:Object.fromEntries(Object.entries(v.fx||{}).filter(([k,c])=>c==='hit'||c==='lunge')),
     log:(v.log||[]).map(s=>String(s).replace(/[<>]/g,'')), battleEnded:!!v.battleEnded, gid:v.gid, online:true, mode:'online', sel:keepSel};
  if(NET) NET.wait=false;
  if(newGameStarted){ if($('#modal').classList.contains('on')) modalPick(-1); show('game'); }
  render();
}
function findCard(uid){
  if(!G || uid==null) return null;
  for(const P of G.p) for(const z of ['m','st','hand','gy']){ const c=(P[z]||[]).find(x=>x && x.uid===uid && !x.hidden); if(c) return c; }
  return null;
}
