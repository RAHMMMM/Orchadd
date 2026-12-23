// Orchard frontend. Server builds every transaction, the wallet only signs.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const app = $('#app');
const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = a => a ? a.slice(0, 4) + '...' + a.slice(-4) : '';
const n = (v, d = 2) => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 });
const usd = v => { v = Number(v || 0); if (v >= 1e9) return '$' + n(v / 1e9, 2) + 'B'; if (v >= 1e6) return '$' + n(v / 1e6, 2) + 'M'; if (v >= 1e3) return '$' + n(v / 1e3, 1) + 'K'; return '$' + n(v, v < 1 ? 4 : 2); };
const zec = (v, d) => { v = Number(v || 0); const dd = d ?? (v >= 100 ? 1 : v >= 1 ? 3 : v >= 0.01 ? 4 : 6); return n(v, dd) + ' ZEC'; };
const ago = t => { if (!t) return ''; const s = Math.max(1, Math.floor(Date.now() / 1000 - t)); if (s < 60) return s + 's'; if (s < 3600) return Math.floor(s / 60) + 'm'; if (s < 86400) return Math.floor(s / 3600) + 'h'; return Math.floor(s / 86400) + 'd'; };
const svgIcon = d => `<svg viewBox="0 0 24 24" fill="none" stroke="url(#pl)" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

async function api(path, opts) {
  const r = await fetch('/api/' + path, opts ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(opts) } : undefined);
  let j = {}; try { j = await r.json(); } catch {}
  if (!r.ok) throw new Error(j.error || 'Request failed (' + r.status + ')');
  return j;
}
function toast(msg, kind = '', ms = 5200) {
  const el = document.createElement('div'); el.className = 'toast ' + kind; el.innerHTML = msg; $('#toasts').append(el);
  setTimeout(() => { el.style.transition = 'opacity .4s'; el.style.opacity = 0; setTimeout(() => el.remove(), 400); }, ms);
}
const solscan = sig => `<a href="https://solscan.io/tx/${sig}" target="_blank" rel="noopener">View on Solscan</a>`;

/* ---------------- wallet ---------------- */
const W = { pk: null, p: null };
function provider() { return window.phantom?.solana || window.solflare || window.backpack?.solana || window.solana || null; }
async function connect() {
  const p = provider();
  if (!p) {
    if (/Mobi|Android/i.test(navigator.userAgent)) location.href = 'https://phantom.app/ul/browse/' + encodeURIComponent(location.href) + '?ref=' + encodeURIComponent(location.origin);
    else toast('Install Phantom, Solflare or Backpack to continue.', 'err');
    throw new Error('No wallet');
  }
  const r = await p.connect();
  W.p = p; W.pk = (r?.publicKey || p.publicKey).toString();
  try { localStorage.setItem('orchard_w', '1'); } catch {}
  renderWallet(); route();
  return W.pk;
}
async function disconnect() { try { await W.p?.disconnect?.(); } catch {} W.pk = null; try { localStorage.removeItem('orchard_w'); } catch {} renderWallet(); route(); }
function renderWallet() { const b = $('#wbtn'); b.textContent = W.pk ? short(W.pk) : 'Connect'; b.className = 'btn btn-s ' + (W.pk ? 'btn-g' : 'btn-p'); }
$('#wbtn').addEventListener('click', () => W.pk ? disconnect() : connect().catch(() => {}));
(async () => { try { if (localStorage.getItem('orchard_w')) { const p = provider(); if (p) { const r = await p.connect({ onlyIfTrusted: true }); W.p = p; W.pk = (r?.publicKey || p.publicKey).toString(); renderWallet(); route(); } } } catch {} })();
const T = () => window.solanaWeb3.Transaction;
const b64ToBytes = b => Uint8Array.from(atob(b), c => c.charCodeAt(0));
const bytesToB64 = u => { let s = ''; u.forEach(x => s += String.fromCharCode(x)); return btoa(s); };
async function signSend(built, label) {
  const tx = T().from(b64ToBytes(built.tx));
  const signed = await W.p.signTransaction(tx);
  toast(label + ' sent. Waiting for confirmation...', '', 3500);
  const r = await api('send', { tx: bytesToB64(signed.serialize()), lastValidBlockHeight: built.lastValidBlockHeight });
  if (r.ok) toast(label + ' confirmed. ' + solscan(r.sig), 'ok', 8000); else toast(label + ' is still confirming. ' + solscan(r.sig), '', 9000);
  return r;
}
async function signSendAll(list, label) {
  const txs = list.map(b => T().from(b64ToBytes(b.tx)));
  const signed = await W.p.signAllTransactions(txs);
  const sigs = [];
  for (let i = 0; i < signed.length; i++) {
    const r = await api('send', { tx: bytesToB64(signed[i].serialize()), lastValidBlockHeight: list[i].lastValidBlockHeight });
    sigs.push(r.sig); toast(`${label} ${i + 1} of ${signed.length} done`, 'ok', 3000);
  }
  return sigs;
}

/* ---------------- shared data ---------------- */
let BOARD = null, boardAt = 0;
async function board(force) { if (!force && BOARD && Date.now() - boardAt < 8000) return BOARD; BOARD = await api('coins'); boardAt = Date.now(); $('#zecPx').textContent = BOARD.zecUsd ? '$' + n(BOARD.zecUsd, 2) : '...'; return BOARD; }
board().catch(() => {});

/* ---------------- router ---------------- */
let cleanup = [];
function onLeave(fn) { cleanup.push(fn); }
function route() {
  cleanup.forEach(f => { try { f(); } catch {} }); cleanup = [];
  const h = location.hash.replace(/^#\/?/, '');
  const [page, arg] = h.split('/');
  $$('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === (page || 'home')));
  window.scrollTo({ top: 0 });
  if (page === 'coin' && arg) return coinPage(arg);
  if (page === 'plant') return plantPage();
  if (page === 'yield') return yieldPage();
  if (page === 'me') return mePage();
  if (page === 'admin') return adminPage();
  return homePage();
}
addEventListener('hashchange', route);

/* ---------------- home ---------------- */
function coinCard(c) {
  return `<a class="card coin fade" href="#/coin/${c.mint}">
    <div class="top"><img class="av" ${c.image ? `src="${esc(c.image)}"` : ''} alt="" loading="lazy">
      <div style="min-width:0"><div class="nm">${esc(c.name)}</div><div class="tk">$${esc(c.symbol)} · ${ago(c.createdAt)} ago</div></div>
      ${c.harvested ? '<span class="badge" style="margin-left:auto">HARVESTED</span>' : ''}</div>
    <div class="row"><span class="mc">${usd(c.mcapUsd)}</span><span class="mono dim" style="font-size:12px">${zec(c.mcapZec, 1)}</span></div>
    <div class="prog"><i style="width:${(c.progress * 100).toFixed(1)}%"></i></div>
    <div class="ft"><span>${(c.progress * 100).toFixed(1)}% to harvest</span><span>${zec(c.raisedZec, 2)} raised</span></div>
  </a>`;
}
async function homePage() {
  app.innerHTML = `
  <section class="hero"><div class="wrap">
    <div class="hero-g">
      <div class="fade">
        <span class="pill"><b>ZEC</b>The first launchpad where every coin pairs with Zcash</span>
        <h1><span class="plat">Every coin grows</span><br><span class="serif sheen">in ZEC.</span></h1>
        <p class="lead">Plant a coin on Solana with ZEC on the other side of every trade. When it fills its curve, liquidity is harvested into a locked Meteora pool. Half of every fee flows back to Orchard holders, paid in ZEC.</p>
        <div class="ctas"><a class="btn btn-p" href="#/plant">Plant a coin</a><a class="btn btn-g" href="#grove">Explore the grove</a></div>
      </div>
      <div class="viz card edge fade"><canvas id="hv"></canvas>
        <div class="tag" style="left:16px;top:16px">HARVEST LINE <b id="hvLine">120 ZEC</b></div>
        <div class="tag" style="right:16px;bottom:16px">YIELD TO HOLDERS <b class="zec">ZEC</b></div>
      </div>
    </div>
    <div class="stats" id="stats">
      ${['Coins planted', 'ZEC raised', 'Harvested', 'ZEC paid to holders'].map(l => `<div class="stat"><div class="label">${l}</div><div class="v skel" style="height:36px;width:60%"></div></div>`).join('')}
    </div>
  </div></section>

  <section id="grove"><div class="wrap">
    <div class="sh"><div><div class="label">THE GROVE</div><h2 class="plat">Live on Orchard</h2></div><p>Every coin below trades against ZEC on its own bonding curve. Watch them grow toward harvest.</p></div>
    <div class="bar">
      <div class="tabs" id="tabs"><button data-s="new" class="on">New</button><button data-s="top">Top</button><button data-s="near">Near harvest</button><button data-s="done">Harvested</button></div>
      <input class="search" id="q" placeholder="Search name, ticker or address">
    </div>
    <div class="grid coins" id="coins">${Array(6).fill('<div class="card" style="height:156px"><div class="skel" style="height:100%"></div></div>').join('')}</div>
  </div></section>

  <section><div class="wrap">
    <div class="sh"><div><div class="label">THE SEASON</div><h2 class="plat">From seed to harvest</h2></div><p>Four stages, all on chain, all quoted in ZEC.</p></div>
    <div class="grid steps">
      ${[
        ['Plant', 'Name it, add an image, and launch with an optional first buy in ZEC. The mint is fixed at one billion, with no more ever minted.', '<path d="M12 21v-8"/><path d="M12 13c0-4.4 3.2-8 8-8 0 4.4-3.6 8-8 8z"/><path d="M12 16c0-3.3-2.7-6-6.5-6 0 3.3 2.9 6 6.5 6z"/>'],
        ['Grow', 'People buy and sell with ZEC. A 60 second anti sniper fee falls from 50% to 1%, so bots pay for rushing in.', '<path d="M3 17l5-5 4 3 8-8"/><path d="M15 7h5v5"/>'],
        ['Harvest', 'At the harvest line the curve closes and its ZEC becomes a Meteora DAMM v2 pool. All of that liquidity is locked forever.', '<circle cx="12" cy="12" r="8"/><path d="M8.5 9h7l-7 6h7"/>'],
        ['Yield', 'Half of every fee goes to the creator, the other half to Orchard Yield. 80% of Yield is paid to Orchard holders in ZEC.', '<path d="M12 3v18"/><path d="M5 10l7-7 7 7"/><path d="M5 21h14"/>'],
      ].map((s, i) => `<div class="card step edge"><span class="n">0${i + 1}</span><div class="ic">${svgIcon(s[2])}</div><h3>${s[0]}</h3><p>${s[1]}</p></div>`).join('')}
    </div>
  </div></section>

  <section><div class="wrap">
    <div class="grid mech">
      <div class="card pad edge">
        <div class="label">WHERE EVERY FEE GOES</div>
        <h2 style="font-size:clamp(26px,3vw,38px);margin-top:10px"><span class="plat">1% of every trade, paid in </span><span class="serif zec">ZEC</span></h2>
        <div class="split"><div class="a"><b>50%</b>Creator</div><div class="b"><b>40%</b>Holders</div><div class="c"><b>10%</b></div></div>
        <div style="display:flex;justify-content:space-between;margin-top:10px;font-size:12.5px" class="dim"><span>Claim anytime from My coins</span><span>Paid out each harvest epoch</span></div>
        <div class="ex"><div class="kv"><span>Someone buys 10 ZEC of a coin</span><span class="mono">0.1 ZEC fee</span></div><div class="kv"><span>The coin's creator gets</span><span class="mono">0.05 ZEC</span></div><div class="kv"><span>Orchard holders get</span><span class="mono zec">0.04 ZEC</span></div><div class="kv"><span>Treasury gets</span><span class="mono">0.01 ZEC</span></div></div>
        <p class="note" style="margin-top:14px">After harvest, the locked pool keeps earning a 1% LP fee that follows the same split.</p>
      </div>
      <div class="card pad edge">
        <div class="label">ANTI SNIPER FEE · FIRST 60 SECONDS</div>
        <svg viewBox="0 0 300 140" style="width:100%;margin-top:14px">
          <defs><linearGradient id="fa" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4b728" stop-opacity=".35"/><stop offset="1" stop-color="#f4b728" stop-opacity="0"/></linearGradient></defs>
          <path d="M0 10 C 40 70, 90 110, 300 128 L300 140 L0 140Z" fill="url(#fa)"/>
          <path d="M0 10 C 40 70, 90 110, 300 128" fill="none" stroke="url(#gd)" stroke-width="2.2"/>
          <text class="svgt" x="10" y="26" fill="#eef0f4">50%</text><text class="svgt" x="270" y="118" fill="#eef0f4">1%</text>
          <text class="svgt" x="4" y="138" fill="#5d636d" style="font-size:9px">0s</text><text class="svgt" x="280" y="138" fill="#5d636d" style="font-size:9px">60s</text>
        </svg>
        <div class="kv"><span>Creator launch buy</span><span>Skips the anti sniper fee</span></div>
        <div class="kv"><span>Supply</span><span>1,000,000,000, fixed</span></div>
        <div class="kv"><span>Harvest liquidity</span><span>100% locked forever</span></div>
      </div>
    </div>
  </div></section>`;
  heroViz();
  let sort = 'new', q = '';
  const draw = () => {
    if (!BOARD) return;
    let list = BOARD.coins.slice();
    if (q) { const s = q.toLowerCase(); list = list.filter(c => c.name.toLowerCase().includes(s) || c.symbol.toLowerCase().includes(s) || c.mint.toLowerCase().startsWith(s)); }
    if (sort === 'top') list.sort((a, b) => b.mcapZec - a.mcapZec);
    if (sort === 'near') list = list.filter(c => !c.harvested).sort((a, b) => b.progress - a.progress);
    if (sort === 'done') list = list.filter(c => c.harvested);
    $('#coins').innerHTML = list.length ? list.map(coinCard).join('') : `<div class="card empty" style="grid-column:1/-1"><h3>${BOARD.live ? 'Nothing here yet' : 'The grove opens soon'}</h3><p>${BOARD.live ? 'Be the first to plant a coin in this patch.' : 'Orchard is getting ready to open. Follow along on X.'}</p>${BOARD.live ? '<a class="btn btn-p" style="margin-top:18px" href="#/plant">Plant a coin</a>' : ''}</div>`;
  };
  $('#tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; sort = b.dataset.s; $$('#tabs button').forEach(x => x.classList.toggle('on', x === b)); draw(); });
  $('#q').addEventListener('input', e => { q = e.target.value.trim(); draw(); });
  const load = async () => {
    try {
      const b = await board(true); draw();
      $('#hvLine').textContent = n(b.harvestMcapZec || 120, 0) + ' ZEC MC';
      let paid = 0; try { paid = (await api('yield')).totalPaidZec; } catch {}
      const vals = [n(b.coins.length, 0), n(b.coins.reduce((s, c) => s + c.raisedZec, 0), 2), n(b.coins.filter(c => c.harvested).length, 0), n(paid, 3)];
      $$('#stats .v').forEach((el, i) => { el.classList.remove('skel'); el.removeAttribute('style'); el.innerHTML = i % 2 && i ? `<span class="plat">${vals[i]}</span> <span class="zec" style="font-size:.5em">ZEC</span>` : `<span class="plat">${vals[i]}</span>`; });
    } catch (e) { $('#coins').innerHTML = `<div class="card empty" style="grid-column:1/-1"><h3>Could not load the grove</h3><p>${esc(e.message)}</p></div>`; }
  };
  load(); const iv = setInterval(load, 15000); onLeave(() => clearInterval(iv));
}

/* hero canvas: a field of platinum stalks growing toward a gold harvest line; ZEC motes rise to the yield ring */
function heroViz() {
  const cv = $('#hv'); if (!cv) return; const g = cv.getContext('2d');
  let W0, H0, dpr, raf, vis = true;
  const stalks = [], motes = [];
  const R = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
  for (let i = 0; i < 46; i++) stalks.push({ x: R(), z: R(), h: .15 + R() * .7, sp: .02 + R() * .05, ph: R() * 6.28 });
  stalks.sort((a, b) => a.z - b.z);
  const size = () => { dpr = Math.min(2, devicePixelRatio || 1); const r = cv.getBoundingClientRect(); W0 = r.width; H0 = r.height; cv.width = W0 * dpr; cv.height = H0 * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0); };
  size(); const ro = new ResizeObserver(size); ro.observe(cv);
  const io = new IntersectionObserver(e => { vis = e[0].isIntersecting; }); io.observe(cv);
  const t0 = performance.now();
  function frame(now) {
    raf = requestAnimationFrame(frame); if (!vis) return;
    const t = (now - t0) / 1000;
    g.clearRect(0, 0, W0, H0);
    const horizon = H0 * .3, ground = H0 * .96, hl = H0 * .2;
    // floor grid
    g.strokeStyle = 'rgba(222,228,238,.06)'; g.lineWidth = 1;
    for (let i = 0; i <= 12; i++) { const y = horizon + (ground - horizon) * Math.pow(i / 12, 1.8); g.beginPath(); g.moveTo(0, y); g.lineTo(W0, y); g.stroke(); }
    for (let i = -10; i <= 10; i++) { g.beginPath(); g.moveTo(W0 / 2 + i * W0 * .03, horizon); g.lineTo(W0 / 2 + i * W0 * .16, ground); g.stroke(); }
    // harvest line
    const grd = g.createLinearGradient(0, 0, W0, 0); grd.addColorStop(0, 'rgba(244,183,40,0)'); grd.addColorStop(.5, 'rgba(244,183,40,.85)'); grd.addColorStop(1, 'rgba(244,183,40,0)');
    g.strokeStyle = grd; g.setLineDash([6, 6]); g.lineDashOffset = -t * 12; g.beginPath(); g.moveTo(0, hl); g.lineTo(W0, hl); g.stroke(); g.setLineDash([]);
    // yield ring
    const rx = W0 * .78, ry = H0 * .11, rr = Math.min(W0, H0) * .06;
    g.strokeStyle = 'rgba(244,183,40,.55)'; g.lineWidth = 1.4; g.beginPath(); g.ellipse(rx, ry, rr * 1.6, rr * .55, 0, 0, 6.283); g.stroke();
    g.fillStyle = 'rgba(244,183,40,.18)'; g.beginPath(); g.arc(rx, ry, rr * .45, 0, 6.283); g.fill();
    // stalks
    for (const s of stalks) {
      const persp = .35 + s.z * .65;
      const baseY = horizon + (ground - horizon) * Math.pow(.15 + s.z * .85, 1.6);
      const x = W0 / 2 + (s.x - .5) * W0 * (.25 + persp * .95);
      const grow = (Math.sin(t * s.sp * 6 + s.ph) * .5 + .5) * .25 + s.h * .75;
      const top = baseY - (baseY - hl) * grow * persp;
      const lg = g.createLinearGradient(0, top, 0, baseY); lg.addColorStop(0, `rgba(255,255,255,${.85 * persp})`); lg.addColorStop(1, `rgba(140,148,160,${.15 * persp})`);
      g.strokeStyle = lg; g.lineWidth = 1 + persp * 1.6; g.beginPath(); g.moveTo(x, baseY); g.lineTo(x, top); g.stroke();
      const near = top - hl < 30 * persp;
      g.fillStyle = near ? 'rgba(255,215,122,.95)' : `rgba(236,239,244,${.6 + persp * .4})`;
      g.beginPath(); g.ellipse(x + 4 * persp, top, 5 * persp, 2.2 * persp, -.6, 0, 6.283); g.fill();
      g.beginPath(); g.ellipse(x - 4 * persp, top + 5 * persp, 4.4 * persp, 2 * persp, .6, 0, 6.283); g.fill();
      if (R() < .012 * persp) motes.push({ x, y: top, vx: (rx - x) / 140, vy: (ry - top) / 140, life: 0 });
    }
    // motes
    for (let i = motes.length - 1; i >= 0; i--) {
      const m = motes[i]; m.life++; const k = m.life / 140; m.x += m.vx * (1 + Math.sin(k * 3) * .2); m.y += m.vy - Math.sin(k * 3.14) * .6;
      const a = Math.sin(k * 3.14); g.fillStyle = `rgba(255,215,122,${a})`; g.beginPath(); g.arc(m.x, m.y, 1.8 + a * 1.2, 0, 6.283); g.fill();
      if (m.life > 140) motes.splice(i, 1);
    }
  }
  raf = requestAnimationFrame(frame);
  onLeave(() => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); });
}

/* ---------------- coin page ---------------- */
async function coinPage(mint) {
  app.innerHTML = `<div class="wrap"><div class="cp"><div><div class="card skel" style="height:420px"></div></div><div class="card skel" style="height:420px"></div></div></div>`;
  let c;
  try { c = await api('coin?mint=' + encodeURIComponent(mint)); } catch (e) { app.innerHTML = `<div class="wrap"><div class="card empty" style="margin-top:40px"><h3>Coin not found</h3><p>${esc(e.message)}</p><a class="btn btn-g" style="margin-top:16px" href="#/">Back to the grove</a></div></div>`; return; }
  let side = 'buy';
  const socials = [['twitter', 'X'], ['telegram', 'Telegram'], ['website', 'Website']].filter(([k]) => c[k]).map(([k, l]) => `<a class="ca" href="${esc(c[k])}" target="_blank" rel="noopener">${l}</a>`).join('');
  app.innerHTML = `<div class="wrap"><div class="cp fade">
    <div>
      <div class="ch"><img class="av" src="${esc(c.image)}" alt="" onerror="this.style.visibility='hidden'">
        <div style="min-width:0"><h1 class="plat">${esc(c.name)}</h1><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;align-items:center"><span class="mono dim">$${esc(c.symbol)}</span><button class="ca" id="copyCa">${short(c.mint)} · Copy</button>${socials}${c.harvested ? '<span class="badge">HARVESTED</span>' : ''}</div></div></div>
      ${c.description ? `<p class="dim" style="margin-top:14px;max-width:680px">${esc(c.description)}</p>` : ''}
      <div class="card chart edge"><canvas id="cc"></canvas><div class="ov"><div class="label">PRICE IN ZEC</div><div class="v plat" id="pxv">${tinyHtml(c.priceZec)}</div><div class="mono dim" style="font-size:12px">${usd(c.priceUsd)} per token</div></div></div>
      <div class="mini">
        <div class="card"><div class="label">Market cap</div><div class="v">${usd(c.mcapUsd)}</div><div class="mono dim" style="font-size:11.5px">${zec(c.mcapZec, 1)}</div></div>
        <div class="card"><div class="label">Raised</div><div class="v">${zec(c.raisedZec, 2)}</div><div class="mono dim" style="font-size:11.5px">of ${zec(c.harvestZec, 2)}</div></div>
        <div class="card"><div class="label">24h volume</div><div class="v">${zec(c.vol24Zec, 2)}</div><div class="mono dim" style="font-size:11.5px">${usd(c.vol24Zec * c.zecUsd)}</div></div>
        <div class="card"><div class="label">Fees earned</div><div class="v zec">${zec(c.creatorFeesZec + c.yieldFeesZec, 4)}</div><div class="mono dim" style="font-size:11.5px">unclaimed</div></div>
      </div>
      <div class="card" style="margin-top:16px"><div style="padding:16px 18px 4px" class="label">RECENT TRADES</div><div class="scroll"><table class="tbl"><thead><tr><th>Wallet</th><th>Side</th><th>ZEC</th><th>Tokens</th><th>Age</th></tr></thead><tbody>
        ${c.trades.length ? c.trades.map(t => `<tr><td class="mono">${short(t.wallet)}</td><td class="${t.side === 'buy' ? 'up' : 'down'}">${t.side === 'buy' ? 'Buy' : 'Sell'}</td><td class="mono">${n(t.zec, 4)}</td><td class="mono">${n(t.tokens, 0)}</td><td class="dim"><a href="https://solscan.io/tx/${t.sig}" target="_blank" rel="noopener">${ago(t.t)}</a></td></tr>`).join('') : '<tr><td colspan="5" class="dim" style="text-align:center;padding:26px">No trades yet. Be the first.</td></tr>'}
      </tbody></table></div></div>
    </div>
    <div>
      <div class="card trade edge">
        ${c.migrated ? `<div class="empty" style="padding:26px 8px"><h3>Harvested</h3><p>This coin's liquidity now lives in a locked Meteora pool.</p><a class="btn btn-p btn-w" style="margin-top:16px" target="_blank" rel="noopener" href="https://jup.ag/swap/${ZEC_MINT_UI}-${c.mint}">Trade on Jupiter</a></div>` : `
        <div class="seg"><button class="b on" data-side="buy">Buy</button><button class="s" data-side="sell">Sell</button></div>
        <div class="amt"><input id="amt" inputmode="decimal" placeholder="0.0" autocomplete="off"><span id="unit">ZEC</span></div>
        <div class="presets" id="pre"></div>
        <div class="qt" id="qt"><div class="kv"><span>You receive</span><span class="mono" id="qOut">...</span></div><div class="kv"><span>Minimum after slippage</span><span class="mono" id="qMin">...</span></div><div class="kv"><span>Slippage</span><span><select id="slip" class="mono" style="background:none;border:0;color:var(--ink)"><option>0.5</option><option selected>1</option><option>3</option><option>5</option><option>10</option></select>%</span></div></div>
        <button class="btn btn-p btn-w" id="go">Connect wallet</button>`}
        <div class="ring">
          <svg width="64" height="64" viewBox="0 0 64 64"><circle cx="32" cy="32" r="27" fill="none" stroke="rgba(255,255,255,.07)" stroke-width="5"/><circle cx="32" cy="32" r="27" fill="none" stroke="url(#gd)" stroke-width="5" stroke-linecap="round" stroke-dasharray="${(c.progress * 169.6).toFixed(1)} 200" transform="rotate(-90 32 32)"/></svg>
          <div><div style="font-weight:600;font-size:18px">${(c.progress * 100).toFixed(1)}% grown</div><div class="dim" style="font-size:13px">${c.harvested ? 'Harvested into locked liquidity' : zec(Math.max(0, c.harvestZec - c.raisedZec), 2) + ' more until harvest'}</div></div>
        </div>
      </div>
      <div class="card pad" style="margin-top:16px"><div class="kv"><span>Creator</span><a class="mono" href="https://solscan.io/account/${c.creator}" target="_blank" rel="noopener">${short(c.creator)}</a></div><div class="kv"><span>Pool</span><a class="mono" href="https://solscan.io/account/${c.pool}" target="_blank" rel="noopener">${short(c.pool)}</a></div><div class="kv"><span>Paired with</span><span class="zec">ZEC</span></div><div class="kv"><span>Launched</span><span>${ago(c.createdAt)} ago</span></div></div>
    </div>
  </div></div>`;
  $('#copyCa').onclick = () => { navigator.clipboard?.writeText(c.mint); toast('Address copied', 'ok', 2000); };
  drawChart($('#cc'), c);
  if (c.migrated) return;
  const amt = $('#amt'), go = $('#go');
  const presets = () => { $('#pre').innerHTML = (side === 'buy' ? ['0.05', '0.1', '0.5', '1'] : ['25%', '50%', '75%', '100%']).map(v => `<button data-v="${v}">${side === 'buy' ? v + ' ZEC' : v}</button>`).join(''); };
  let myBal = 0;
  const loadBal = async () => { if (!W.pk) return; try { const r = await fetch('/api/balance?wallet=' + W.pk + '&mint=' + c.mint).then(r => r.json()); myBal = r.token || 0; } catch {} };
  const setBtn = () => { go.textContent = !W.pk ? 'Connect wallet' : side === 'buy' ? 'Buy $' + c.symbol : 'Sell $' + c.symbol; go.className = 'btn btn-w ' + (side === 'buy' ? 'btn-p' : 'btn-g'); };
  let qt;
  const quote = () => {
    clearTimeout(qt); const v = amt.value.trim();
    if (!v || !(Number(v) > 0)) { $('#qOut').textContent = '...'; $('#qMin').textContent = '...'; return; }
    qt = setTimeout(async () => {
      try { const q = await api(`trade?mint=${c.mint}&side=${side}&amount=${encodeURIComponent(v)}&slippage=${$('#slip').value}`); const u = side === 'buy' ? ' $' + c.symbol : ' ZEC'; $('#qOut').textContent = n(q.out, side === 'buy' ? 0 : 6) + u; $('#qMin').textContent = n(q.minOut, side === 'buy' ? 0 : 6) + u; }
      catch (e) { $('#qOut').textContent = e.message.slice(0, 40); $('#qMin').textContent = '...'; }
    }, 280);
  };
  $('.seg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; side = b.dataset.side; $$('.seg button').forEach(x => x.classList.toggle('on', x === b)); $('#unit').textContent = side === 'buy' ? 'ZEC' : '$' + c.symbol; amt.value = ''; presets(); setBtn(); quote(); loadBal(); });
  $('#pre').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const v = b.dataset.v; if (v.endsWith('%')) { amt.value = myBal ? String(Math.floor(myBal * parseInt(v) / 100 * 1e6) / 1e6) : ''; if (!myBal) toast(W.pk ? 'You hold none of this coin yet.' : 'Connect your wallet first.', ''); } else amt.value = v; quote(); });
  amt.addEventListener('input', quote); $('#slip').addEventListener('change', quote);
  go.addEventListener('click', async () => {
    try {
      if (!W.pk) { await connect(); return; }
      const v = amt.value.trim(); if (!(Number(v) > 0)) return toast('Enter an amount', 'err');
      go.disabled = true; go.textContent = 'Preparing...';
      const built = await api('trade', { mint: c.mint, side, amount: v, slippage: $('#slip').value, wallet: W.pk });
      go.textContent = 'Confirm in wallet...';
      await signSend(built, side === 'buy' ? 'Buy' : 'Sell');
      amt.value = ''; setTimeout(() => coinPage(mint), 1500);
    } catch (e) { if (!/User rejected|No wallet/i.test(e.message)) toast(esc(e.message), 'err'); } finally { go.disabled = false; setBtn(); }
  });
  presets(); setBtn(); loadBal();
  const iv = setInterval(async () => { try { const f = await api('coin?mint=' + encodeURIComponent(mint)); $('#pxv').innerHTML = tinyHtml(f.priceZec); c.trades = f.trades; drawChart($('#cc'), f); } catch {} }, 12000);
  onLeave(() => clearInterval(iv));
}
const ZEC_MINT_UI = 'A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS';
function tinyHtml(v) { v = Number(v || 0); if (!v) return '0'; if (v >= 0.001) return n(v, 6); const e = Math.floor(Math.log10(v)); const z = -e - 1; const sig = String(Math.round(v * 10 ** (-e + 3))).slice(0, 4); return `0.0<sub style="font-size:.55em">${z}</sub>${sig}`; }
function drawChart(cv, c) {
  const g = cv.getContext('2d'); const dpr = Math.min(2, devicePixelRatio || 1); const r = cv.getBoundingClientRect(); const W0 = r.width, H0 = r.height; cv.width = W0 * dpr; cv.height = H0 * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0);
  let pts = c.trades.slice().reverse().map(t => ({ t: t.t, p: t.price }));
  const now = Date.now() / 1000;
  if (pts.length < 2) pts = [{ t: c.createdAt || now - 3600, p: c.priceZec * .985 }, { t: now, p: c.priceZec }];
  pts.push({ t: now, p: c.priceZec });
  const t0 = pts[0].t, t1 = Math.max(now, t0 + 1); let lo = Math.min(...pts.map(p => p.p)), hi = Math.max(...pts.map(p => p.p)); if (hi === lo) { hi *= 1.02; lo *= .98; }
  const pad = { l: 16, r: 16, t: 96, b: 24 };
  const X = t => pad.l + (t - t0) / (t1 - t0) * (W0 - pad.l - pad.r), Y = p => pad.t + (1 - (p - lo) / (hi - lo)) * (H0 - pad.t - pad.b);
  g.clearRect(0, 0, W0, H0);
  g.strokeStyle = 'rgba(222,228,238,.05)'; for (let i = 0; i < 4; i++) { const y = pad.t + i * (H0 - pad.t - pad.b) / 3; g.beginPath(); g.moveTo(pad.l, y); g.lineTo(W0 - pad.r, y); g.stroke(); }
  const path = () => { g.beginPath(); pts.forEach((p, i) => { const x = X(p.t), y = Y(p.p); if (i) { const prev = pts[i - 1]; g.lineTo(x, Y(prev.p)); g.lineTo(x, y); } else g.moveTo(x, y); }); };
  path(); g.lineTo(X(pts[pts.length - 1].t), H0); g.lineTo(X(pts[0].t), H0); g.closePath();
  const fg = g.createLinearGradient(0, pad.t, 0, H0); fg.addColorStop(0, 'rgba(236,239,244,.16)'); fg.addColorStop(1, 'rgba(236,239,244,0)'); g.fillStyle = fg; g.fill();
  path(); const lg = g.createLinearGradient(0, 0, W0, 0); lg.addColorStop(0, '#8f96a1'); lg.addColorStop(.7, '#f4f6f9'); lg.addColorStop(1, '#ffd77a'); g.strokeStyle = lg; g.lineWidth = 2; g.stroke();
  const lx = X(pts[pts.length - 1].t), ly = Y(pts[pts.length - 1].p);
  g.fillStyle = 'rgba(244,183,40,.25)'; g.beginPath(); g.arc(lx - 2, ly, 9, 0, 6.283); g.fill(); g.fillStyle = '#f4b728'; g.beginPath(); g.arc(lx - 2, ly, 3.5, 0, 6.283); g.fill();
}

/* ---------------- plant ---------------- */
function plantPage() {
  app.innerHTML = `<div class="wrap"><div class="plant fade">
    <div class="card pad edge">
      <div class="label">PLANT A COIN</div>
      <h1 style="font-size:clamp(30px,4vw,46px);margin-top:8px"><span class="plat">Plant it in </span><span class="serif zec">ZEC</span></h1>
      <p class="dim" style="margin-top:8px">Your coin trades against ZEC from its first block. You earn half of every fee, in ZEC.</p>
      <div class="f"><label>Image</label><label class="drop" for="img"><img class="av" id="imgP" alt=""><div><div style="font-weight:600">Upload an image</div><div class="dim" style="font-size:13px">PNG, JPG, WEBP or GIF. Square works best.</div></div></label><input type="file" id="img" accept="image/png,image/jpeg,image/webp,image/gif" hidden></div>
      <div class="two"><div class="f"><label for="nm">Name</label><input class="in" id="nm" maxlength="32" placeholder="Orchard Shiba"></div><div class="f"><label for="sy">Ticker</label><input class="in mono" id="sy" maxlength="10" placeholder="SHIBZ"></div></div>
      <div class="f"><label for="ds">Description</label><textarea class="in" id="ds" maxlength="500" placeholder="What is this coin about?"></textarea></div>
      <div class="three"><div class="f"><label for="tw">X</label><input class="in" id="tw" placeholder="x.com/yourcoin"></div><div class="f"><label for="tg">Telegram</label><input class="in" id="tg" placeholder="t.me/yourcoin"></div><div class="f"><label for="ws">Website</label><input class="in" id="ws" placeholder="yourcoin.xyz"></div></div>
      <div class="f"><label for="bz">Launch buy (optional)</label><div class="amt" style="margin:0"><input id="bz" inputmode="decimal" placeholder="0.0" autocomplete="off"><span>ZEC</span></div><span class="dim" style="font-size:12.5px">Your launch buy goes in first and skips the anti sniper fee.</span></div>
      <button class="btn btn-p btn-w" id="plant" style="margin-top:22px;height:54px">Plant coin</button>
      <p class="note">Planting costs a small Solana network fee. Supply is fixed at one billion and nothing is minted later. When the curve fills, liquidity is locked forever.</p>
    </div>
    <div>
      <div class="label" style="margin:4px 0 10px">PREVIEW</div>
      <div id="pv"></div>
      <div class="card pad" style="margin-top:16px"><div class="kv"><span>Starting market cap</span><span>8 ZEC</span></div><div class="kv"><span>Harvest at</span><span>120 ZEC market cap</span></div><div class="kv"><span>Your fee share</span><span class="zec">50%, paid in ZEC</span></div><div class="kv"><span>After harvest</span><span>Meteora DAMM v2, locked</span></div></div>
    </div>
  </div></div>`;
  let img = '';
  const pv = () => { $('#pv').innerHTML = coinCard({ mint: '', name: $('#nm').value || 'Your coin', symbol: ($('#sy').value || 'TICKER').toUpperCase(), image: img, createdAt: Date.now() / 1000, mcapUsd: 8 * (BOARD?.zecUsd || 0), mcapZec: 8, progress: 0, raisedZec: Number($('#bz').value) || 0 }).replace('href="#/coin/"', 'href="javascript:void 0"'); };
  ['nm', 'sy', 'bz'].forEach(id => $('#' + id).addEventListener('input', pv)); pv();
  $('#img').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    if (f.type === 'image/gif') { if (f.size > 1.8e6) return toast('GIF must be under 1.8 MB', 'err'); img = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); }); }
    else { const bm = await createImageBitmap(f); const s = Math.min(1, 640 / Math.max(bm.width, bm.height)); const c = document.createElement('canvas'); c.width = Math.round(bm.width * s); c.height = Math.round(bm.height * s); c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height); img = c.toDataURL('image/webp', .9); if (!img.startsWith('data:image/webp')) img = c.toDataURL('image/png'); }
    $('#imgP').src = img; pv();
  });
  $('#plant').addEventListener('click', async () => {
    const btn = $('#plant');
    try {
      if (!W.pk) await connect();
      if (!img) return toast('Add an image first', 'err');
      btn.disabled = true; btn.textContent = 'Uploading and preparing...';
      const built = await api('launch', { wallet: W.pk, name: $('#nm').value, symbol: $('#sy').value, description: $('#ds').value, twitter: $('#tw').value, telegram: $('#tg').value, website: $('#ws').value, image: img, buyZec: $('#bz').value || 0 });
      btn.textContent = 'Confirm in wallet...';
      const r = await signSend(built, 'Planting');
      if (r.ok || r.pending) setTimeout(() => { location.hash = '#/coin/' + built.mint; }, 1800);
    } catch (e) { if (!/User rejected|No wallet/i.test(e.message)) toast(esc(e.message), 'err'); } finally { btn.disabled = false; btn.textContent = 'Plant coin'; }
  });
}

/* ---------------- yield ---------------- */
async function yieldPage() {
  app.innerHTML = `<div class="wrap"><div class="yh fade">
    <div class="card pad edge" style="padding:30px">
      <div class="label">ORCHARD YIELD · PAID IN ZEC</div>
      <div class="big plat" id="yPaid" style="margin-top:14px">...</div>
      <div class="dim" style="margin-top:8px">ZEC paid to Orchard holders so far</div>
      <div class="split" style="margin-top:26px"><div class="a"><b id="yPend">...</b>Pending for next epoch</div><div class="b" style="flex:50"><b id="yHold">...</b>Holders earning</div></div>
      <p class="note" style="margin-top:18px">Orchard collects half of every trading fee across every coin in the grove. Each harvest epoch, <b class="zec" id="yShare">80%</b> of it is paid to wallets holding at least <b id="yMin">500,000</b> Orchard tokens, in proportion to how much they hold. The rest funds the treasury.</p>
    </div>
    <div class="card pad edge" style="padding:30px" id="yMe"></div>
  </div>
  <section style="padding-top:24px"><div class="card"><div style="padding:18px 20px 4px" class="label">HARVEST EPOCHS</div><div class="scroll"><table class="tbl"><thead><tr><th>When</th><th>ZEC paid</th><th>Holders paid</th><th>Proof</th></tr></thead><tbody id="yEp"><tr><td colspan="4" class="dim" style="text-align:center;padding:26px">Loading...</td></tr></tbody></table></div></div></section></div>`;
  try {
    const y = await api('yield' + (W.pk ? '?wallet=' + W.pk : ''));
    $('#yPaid').innerHTML = `${n(y.totalPaidZec, 4)} <span class="serif zec" style="font-size:.45em">ZEC</span>`;
    $('#yPend').textContent = zec(y.pendingZec, 4); $('#yHold').textContent = y.eligible != null ? n(y.eligible, 0) : 'Soon';
    $('#yShare').textContent = Math.round(y.holderShare * 100) + '%'; $('#yMin').textContent = n(y.minHold, 0);
    $('#yEp').innerHTML = y.epochs.length ? y.epochs.map(e => `<tr><td>${new Date(e.t * 1000).toLocaleString()}</td><td class="zec mono">${n(e.zec, 5)}</td><td class="mono">${n(e.recipients, 0)}</td><td>${e.sigs?.[0] ? `<a class="dim" href="https://solscan.io/tx/${e.sigs[0]}" target="_blank" rel="noopener">Solscan</a>` : ''}</td></tr>`).join('') : '<tr><td colspan="4" class="dim" style="text-align:center;padding:26px">The first harvest epoch is coming.</td></tr>';
    const me = $('#yMe');
    if (!y.orchMint) me.innerHTML = `<div class="label">YOUR SHARE</div><h2 class="plat" style="font-size:32px;margin-top:12px">The Orchard token is not live yet</h2><p class="dim" style="margin-top:10px">Once it launches, holding it earns you ZEC from every trade in the grove.</p>`;
    else if (!W.pk) me.innerHTML = `<div class="label">YOUR SHARE</div><h2 class="plat" style="font-size:32px;margin-top:12px">See what you earn</h2><p class="dim" style="margin-top:10px">Connect the wallet that holds your Orchard tokens.</p><button class="btn btn-p" style="margin-top:20px" id="yc">Connect wallet</button><div class="ex" style="margin-top:26px"><div class="kv"><span>Hold</span><span class="mono">${n(y.minHold, 0)}+ Orchard tokens</span></div><div class="kv"><span>Get paid</span><span class="zec">ZEC, every harvest epoch</span></div><div class="kv"><span>Staking or lockups</span><span>None. Just hold.</span></div></div>`;
    else {
      const m = y.me || {};
      me.innerHTML = `<div class="label">YOUR SHARE</div>
        <div class="big" style="font-size:56px;margin-top:12px"><span class="plat">${n((m.share || 0) * 100, 4)}%</span></div>
        <div class="kv" style="margin-top:14px"><span>Your Orchard tokens</span><span class="mono">${n(m.balance, 0)}</span></div>
        <div class="kv"><span>Eligible</span><span>${m.eligible ? '<span class="up">Yes</span>' : 'Hold ' + n(y.minHold, 0) + ' to qualify'}</span></div>
        <div class="kv"><span>Estimated next payout</span><span class="zec mono">${zec(m.estNextZec, 6)}</span></div>
        <div class="kv"><span>Paid to you so far</span><span class="zec mono">${zec(m.paidZec, 6)}</span></div>`;
    }
    $('#yc')?.addEventListener('click', () => connect().catch(() => {}));
  } catch (e) { toast(esc(e.message), 'err'); }
}

/* ---------------- my coins ---------------- */
async function mePage() {
  app.innerHTML = `<div class="wrap" style="padding-top:32px"><div class="sh"><div><div class="label">MY COINS</div><h2 class="plat">Your fees, in ZEC</h2></div><p>Every coin you planted earns you half of its trading fees. Claim them here anytime.</p></div><div id="mine"></div></div>`;
  if (!W.pk) { $('#mine').innerHTML = `<div class="card empty"><h3>Connect your wallet</h3><p>See every coin you planted and claim your ZEC.</p><button class="btn btn-p" style="margin-top:18px" id="mc">Connect wallet</button></div>`; $('#mc').onclick = () => connect().catch(() => {}); return; }
  try {
    const r = await api('claim?wallet=' + W.pk);
    if (!r.coins.length) { $('#mine').innerHTML = `<div class="card empty"><h3>No coins planted yet</h3><p>Plant your first coin and start earning ZEC from every trade.</p><a class="btn btn-p" style="margin-top:18px" href="#/plant">Plant a coin</a></div>`; return; }
    $('#mine').innerHTML = `<div class="grid coins">${r.coins.map(c => `<div class="card coin"><div class="top"><img class="av" src="${esc(c.image)}" alt=""><div><div class="nm">${esc(c.name)}</div><div class="tk">$${esc(c.symbol)}</div></div></div><div class="row"><span class="label">Unclaimed</span><span class="mc zec">${zec(c.unclaimedZec, 6)}</span></div><div style="display:flex;gap:8px;margin-top:14px"><a class="btn btn-g btn-s" style="flex:1" href="#/coin/${c.mint}">Open</a><button class="btn btn-z btn-s" style="flex:1" data-pool="${c.pool}" ${c.unclaimedZec > 0 ? '' : 'disabled'}>Claim ZEC</button></div></div>`).join('')}</div>`;
    $('#mine').addEventListener('click', async e => {
      const b = e.target.closest('[data-pool]'); if (!b) return;
      try { b.disabled = true; b.textContent = 'Preparing...'; const built = await api('claim', { wallet: W.pk, pool: b.dataset.pool }); b.textContent = 'Confirm...'; await signSend(built, 'Claim'); setTimeout(mePage, 1500); }
      catch (er) { if (!/User rejected/i.test(er.message)) toast(esc(er.message), 'err'); b.disabled = false; b.textContent = 'Claim ZEC'; }
    });
  } catch (e) { $('#mine').innerHTML = `<div class="card empty"><h3>Could not load</h3><p>${esc(e.message)}</p></div>`; }
}

/* ---------------- admin ---------------- */
let ADM = null;
async function adminAuth() {
  if (ADM && Date.now() / 1000 - ADM.ts < 500) return ADM;
  if (!W.pk) await connect();
  const ts = Math.floor(Date.now() / 1000);
  const { signature } = await W.p.signMessage(new TextEncoder().encode('Orchard admin ' + ts), 'utf8');
  ADM = { wallet: W.pk, ts, sig: window.solanaWeb3 ? bs58enc(signature) : '' };
  return ADM;
}
function bs58enc(bytes) { const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'; let d = [0]; for (const b of bytes) { let c = b; for (let j = 0; j < d.length; j++) { c += d[j] << 8; d[j] = c % 58; c = (c / 58) | 0; } while (c) { d.push(c % 58); c = (c / 58) | 0; } } let s = ''; for (const b of bytes) { if (b) break; s += '1'; } return s + d.reverse().map(x => A[x]).join(''); }
function adminPage() {
  app.innerHTML = `<div class="wrap" style="padding-top:32px;max-width:760px"><div class="label">ADMIN</div><h2 class="plat" style="font-size:36px;margin:8px 0 20px">Orchard control</h2>
  <div class="card pad"><h3>1. Open the grove</h3><p class="dim" style="margin:6px 0 14px">Creates the ZEC curve config on chain. Your wallet becomes the fee claimer.</p><button class="btn btn-p" id="a1">Create config</button><div class="mono dim" id="a1o" style="margin-top:10px;font-size:12px"></div></div>
  <div class="card pad" style="margin-top:12px"><h3>2. Harvest fees</h3><p class="dim" style="margin:6px 0 14px">Claims the Orchard share of fees from every coin into your wallet, in ZEC.</p><button class="btn btn-g" id="a2">Claim Orchard fees</button><div class="mono dim" id="a2o" style="margin-top:10px;font-size:12px"></div></div>
  <div class="card pad" style="margin-top:12px"><h3>3. Pay holders</h3><p class="dim" style="margin:6px 0 14px">Snapshots Orchard holders and pays ZEC pro rata. Usually 80% of what you just claimed.</p><div class="amt" style="margin:0 0 12px"><input id="a3a" inputmode="decimal" placeholder="ZEC to pay out"><span>ZEC</span></div><button class="btn btn-z" id="a3">Build and sign payouts</button><div class="mono dim" id="a3o" style="margin-top:10px;font-size:12px"></div></div></div>`;
  $('#a1').onclick = async () => { try { const a = await adminAuth(); const b = await api('admin', { ...a, action: 'config' }); $('#a1o').textContent = 'Config ' + b.config; const r = await signSend(b, 'Config'); if (r.ok) { const s = await api('admin', { ...a, action: 'saveConfig', config: b.config }); $('#a1o').textContent = 'Live. ' + (s.note || 'Config ' + b.config); } } catch (e) { toast(esc(e.message), 'err'); } };
  $('#a2').onclick = async () => { try { const a = await adminAuth(); const b = await api('admin', { ...a, action: 'harvest' }); if (!b.txs.length) return $('#a2o').textContent = 'Nothing to claim yet.'; $('#a2o').textContent = `Claiming ${n(b.totalZec, 6)} ZEC from ${b.pools} pools`; await signSendAll(b.txs, 'Claim'); $('#a3a').value = String(Math.floor(b.totalZec * 0.8 * 1e6) / 1e6); } catch (e) { toast(esc(e.message), 'err'); } };
  $('#a3').onclick = async () => { try { const a = await adminAuth(); const b = await api('admin', { ...a, action: 'distribute', amountZec: $('#a3a').value }); if (!confirmBox(`Pay ${n(b.payouts.reduce((s, p) => s + p.zec, 0), 6)} ZEC to ${b.recipients} holders in ${b.txs.length} transactions?`)) return; const sigs = await signSendAll(b.txs, 'Payout'); await api('admin', { ...a, action: 'record', payouts: b.payouts, sigs }); $('#a3o').textContent = 'Epoch recorded.'; } catch (e) { toast(esc(e.message), 'err'); } };
}
function confirmBox(msg) { try { return window.confirm(msg); } catch { return true; } }

route();
