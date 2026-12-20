/* Sixfold daily: start screen, tutorial, practice, 3-minute round, results and leaderboard. */
(function () {
  const E = window.Sixfold, SV = window.SixfoldServer;
  const $ = id => document.getElementById(id);
  const API = ((window.SIXFOLD_CONFIG || {}).apiUrl || '').trim();
  const DEMO = !API;

  // ---------- storage ----------
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v) } catch (_) { return d } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch (_) { } },
    del(k) { try { localStorage.removeItem(k) } catch (_) { } }
  };
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16) });
  }
  let device = LS.get('sf-device', null);
  if (!device) { device = 'd' + uuid(); LS.set('sf-device', device) }

  const nyDate = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: E.TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const prettyDate = day => new Date(E.dateStrFromDay(day) + 'T12:00:00Z').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const mmss = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') };
  const todayNum = () => E.dayFromDateStr(nyDate());
  const idle = f => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: 1500 }) : setTimeout(f, 300));

  // ---------- phone niceties ----------
  // A short buzz on phones that support it (Android). Skipped when the player asks for less motion.
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  function buzz(pattern) { if (calm.matches || !navigator.vibrate || (navigator.userActivation && !navigator.userActivation.hasBeenActive)) return; try { navigator.vibrate(pattern) } catch (_) { } }
  // Keep the screen awake while a board is in play: a phone that dims mid-round costs clock time.
  let wake = null;
  async function keepAwake(on) {
    if (!on) { if (wake) { wake.release().catch(() => { }); wake = null } return }
    if (wake || !navigator.wakeLock || document.visibilityState !== 'visible') return;
    try { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null }) } catch (_) { }
  }

  // ---------- server ----------
  // Demo mode runs the same server code in the browser over localStorage.
  function demoStore() {
    const rows = LS.get('sf-demo-rows', []);
    const save = () => LS.set('sf-demo-rows', rows);
    return {
      find: (day, dev) => rows.find(r => r.day === day && r.device === dev) || null,
      listDay: day => rows.filter(r => r.day === day),
      insert: r => { rows.push(r); save() },
      update: () => save()
    };
  }
  async function api(req) {
    req = Object.assign({ device }, req);
    if (DEMO) {
      await new Promise(r => setTimeout(r, 150));
      const j = SV.handle(req, demoStore(), Date.now(), nyDate());
      if (!j.ok) throw new Error(j.error);
      return j;
    }
    const res = await fetch(API, { method: 'POST', body: JSON.stringify(req), redirect: 'follow' });
    const j = await res.json();
    if (!j.ok) throw new Error(j.error || 'Server error');
    return j;
  }
  function beacon(req) {
    req = Object.assign({ device }, req);
    if (DEMO) { SV.handle(req, demoStore(), Date.now(), nyDate()); return }
    try { navigator.sendBeacon(API, JSON.stringify(req)) } catch (_) { }
  }

  // ---------- state ----------
  // mode: daily (the real round), practice (no clock, nothing saved) or tutorial (guided)
  const S = { floats: {}, warned: false, mode: 'daily', P: null, place: [], rot: {}, spin: null, sel: null, par: null, best: null, deadline: 0, offset: 0, phase: 'start', finishing: false, results: null, resTab: 'you', hist: [], flash: '', pop: -1, gaps: new Set(), tut: 0 };
  function showOnly(id) {
    ['startScreen', 'playScreen', 'waitScreen', 'resultsScreen'].forEach(s => $(s).hidden = s !== id);
    document.body.classList.toggle('in-play', id === 'playScreen');
    keepAwake(id === 'playScreen');
    if (id === 'playScreen') armBack(); else if (!sheetOpen()) unwindBack();
    if (id !== 'resultsScreen') clearInterval(nextTick);
    scrollTo(0, 0);
    if (id === 'playScreen') fit();
  }
  const solved = new Map();
  function usePuzzle(P) {
    S.P = P;
    if (!solved.has(P.day)) solved.set(P.day, E.solve(P.board, P.chars, P.seed, 60));
    S.best = solved.get(P.day); S.par = S.best.score;
  }
  function loadDay(day) { if (!S.P || S.P.day !== day) usePuzzle(E.puzzle(day)) }
  // Solving takes a noticeable moment on a phone, so do it while the player is reading, not after they tap.
  const presolve = day => idle(() => { if (!solved.has(day)) { const P = E.puzzle(day); solved.set(day, E.solve(P.board, P.chars, P.seed, 60)) } });
  let practiceDay = 0;
  const nextPractice = () => { practiceDay = 100000 + Math.floor(Math.random() * 9000); presolve(practiceDay) };
  function wait(msg, retry) {
    showOnly('waitScreen'); $('waitMsg').textContent = msg;
    $('retryBtn').hidden = !retry; $('retryBtn').onclick = retry || null;
    document.querySelector('.spinner').hidden = !!retry;
  }

  // ---------- stars ----------
  // Share of the solver's best board for each star. Random boards land near 1 star, sensible play near 3 or 4.
  const STAR_AT = [.2, .35, .5, .7, .9];
  const TIER = ['Warming up', 'Good start', 'Nice', 'Great', 'Excellent', 'Genius'];
  const starScore = (n, par) => Math.ceil(par * STAR_AT[n - 1]);
  function starsOf(score, par) { let n = 0; while (n < 5 && score > 0 && score >= starScore(n + 1, par)) n++; return n }
  // fresh: the last star was just earned, so it gets a pop. each: one element per star, for the results reveal.
  const starHtml = (n, fresh, each) => each
    ? [...Array(5)].map((_, k) => k < n ? `<span style="--i:${k}">★</span>` : `<i style="--i:${k}">★</i>`).join('')
    : (fresh && n ? '★'.repeat(n - 1) + '<b class="newstar">★</b>' : '★'.repeat(n)) + `<i>${'★'.repeat(5 - n)}</i>`;
  // Colors for the pixel-art bursts (fx-layer.js), matched to the game's own.
  const FX_GOLD = ['#2a1604', '#5e3208', '#a05c0c', '#e09414', '#ffc626', '#ffe866', '#fff8c4', '#ffffff'];
  const FX_PARTY = ['#2f6bdb', '#c93c83', '#e8bb2a', '#7a45db', '#5b95ff', '#f070ae', '#ffd23f'];
  const FX_SKY = ['#0a1a3d', '#123070', '#1f4fb0', '#2f6bdb', '#5b95ff', '#a8c8ff', '#ffffff'];
  const fx = (...a) => { try { window.FX && window.FX.at(...a) } catch (_) { } };
  // Stars sit at even spacing along the meter, even though their scores don't.
  function meterPos(score, par) {
    const n = starsOf(score, par); if (n >= 5) return 100;
    const lo = n ? starScore(n, par) : 0, hi = starScore(n + 1, par);
    return (n + (score - lo) / (hi - lo)) * 20;
  }

  // ---------- drawing ----------
  const SHAPE_OF = { blue: 'square', pink: 'circle', gold: 'triangle', purple: 'diamond' };
  function shapeSvg(type, cx, cy, s, fill) {
    const h = s / 2;
    if (type === 'square') return `<rect x="${cx - h * .85}" y="${cy - h * .85}" width="${s * .85}" height="${s * .85}" rx="${s * .12}" fill="${fill}"/>`;
    if (type === 'circle') return `<circle cx="${cx}" cy="${cy}" r="${h * .92}" fill="${fill}"/>`;
    if (type === 'triangle') return `<polygon points="${cx},${cy - h} ${cx + h},${cy + h * .8} ${cx - h},${cy + h * .8}" fill="${fill}"/>`;
    return `<polygon points="${cx},${cy - h} ${cx + h},${cy} ${cx},${cy + h} ${cx - h},${cy}" fill="${fill}"/>`;
  }
  const icon = t => `<svg viewBox="0 0 10 10" aria-hidden="true">${shapeSvg(SHAPE_OF[t], 5, 5, 9, `var(--t-${t})`)}</svg>`;
  function cardSvg(ch, opts = {}) {
    const tc = `var(--t-${ch.type})`;
    let s = `<svg class="cardsvg" viewBox="-0.8 -0.8 31.6 31.6" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">`;
    s += `<rect x="0" y="0" width="30" height="30" rx="3" fill="color-mix(in srgb,${tc} 13%,var(--card))" stroke="${tc}" stroke-width="${opts.match ? 1.9 : 1.1}"/>`;
    ch.slots.forEach((sl, k) => {
      const x = (k % 3) * 10 + 1.2, y = Math.floor(k / 3) * 10 + 1.2, cx = x + 3.8, cy = y + 3.8;
      if (k === 4) {
        const t = String(opts.total != null ? opts.total : E.ownTotal(ch));
        const fs = t.length <= 2 ? 7.4 : t.length === 3 ? 5.4 : t.length === 4 ? 4.1 : 3.2;
        const X0 = x - 1.2, Y0 = y - 1.2, W = 10;
        s += `<rect x="${X0}" y="${Y0}" width="${W}" height="${W}" rx="1.8" fill="${tc}"/>`;
        s += shapeSvg(SHAPE_OF[ch.type], cx, Y0 + 1.7, 2.3, 'var(--card)');
        s += `<text x="${cx}" y="${Y0 + 6.6}" text-anchor="middle" dominant-baseline="central" class="fxt" font-size="${fs}" fill="var(--card)">${t}</text>`;
        return;
      }
      if (!sl) return;
      const txt = sl.op === 'x' ? '×' + sl.v : '+' + sl.v;
      const linked = opts.linked && opts.linked.has(k);
      const fill = linked ? 'var(--link)' : sl.op === 'x' ? 'var(--slot-times)' : 'var(--slot-plus)';
      s += `<rect x="${x - .5}" y="${y - .5}" width="8.6" height="8.6" rx="1.4" fill="${fill}"/>`;
      s += `<text x="${cx}" y="${cy + .2}" text-anchor="middle" dominant-baseline="central" class="fxt" font-size="6" fill="${linked ? 'var(--link-ink)' : 'var(--ink)'}">${txt}</text>`;
    });
    return s + '</svg>';
  }
  // A card as it currently faces. rot maps card id to quarter turns.
  const face = (id, rot = S.rot) => E.turned(S.P.byId.get(id), rot[id] || 0);
  const ev = (place, detail, rot = S.rot) => E.evaluate(S.P.board, S.P.byId, place, detail, rot);
  const blankBoard = () => ({ place: new Array(S.P.board.cells.length).fill(null), rot: {} });
  const SIDES = ['top left', 'top', 'top right', 'left', '', 'right', 'bottom left', 'bottom', 'bottom right'];
  function describeCard(ch) {
    const parts = [];
    ch.slots.forEach((sl, k) => { if (sl && k !== 4) parts.push((sl.op === 'x' ? 'times ' : 'plus ') + sl.v + ' ' + SIDES[k]) });
    return `${ch.type} card worth ${E.ownTotal(ch)}: ${parts.join(', ')}`;
  }

  // Draws a board. interactive: play controls; otherwise a read-only view.
  function drawBoard(bd, place, res, interactive, rot = S.rot) {
    const B = S.P.board, byId = S.P.byId, fc = id => face(id, rot);
    bd.innerHTML = '';
    bd.classList.toggle('readonly', !interactive);
    // Cells span 3 units; the strips between them (where link badges sit) are --g wide, which can be narrower than a unit.
    const tracks = n => [...Array(n).keys()].map(k => 'var(--u) var(--u) var(--u)' + (k < n - 1 ? ' var(--g,var(--u))' : '')).join(' ');
    bd.style.gridTemplateColumns = tracks(B.w);
    bd.style.gridTemplateRows = tracks(B.h);
    B.cells.forEach((info, i) => {
      const cell = document.createElement('div'); cell.className = 'cell'; cell.dataset.i = i; cell.style.setProperty('--i', i);
      cell.style.gridRow = `${4 * info.r + 1} / span 3`; cell.style.gridColumn = `${4 * info.c + 1} / span 3`;
      const id = place[i], ch = id ? fc(id) : null;
      const match = id ? E.colorMatch(info, ch) : false;
      const plusSq = E.isPlusSquare(info), bonus = E.bonusText(info);
      let label = `Square ${i + 1} of ${B.cells.length}, `;
      if (id) {
        const p = res.per[i];
        const linked = new Set(E.SIDES.filter(k => res.conSlot.has(i * 9 + k)));
        cell.classList.add('filled');
        cell.innerHTML = cardSvg(ch, { linked, total: p.score, match });
        if (interactive && S.spin === id) cell.classList.add('spin');
        label += `${describeCard(ch)}, scoring ${p.score}` + (match ? (plusSq ? `, color match adds ${E.COLOR_PLUS}` : ', color match doubles it') : '');
      } else {
        label += 'empty' + (info.type ? (plusSq ? `, adds ${E.COLOR_PLUS} to a ${info.type} card` : `, doubles a ${info.type} card`) : '');
        if (info.type) { cell.classList.add('c-' + info.type); const wm = document.createElement('div'); wm.className = 'wm'; wm.innerHTML = `${icon(info.type)}<b style="color:var(--t-${info.type})">${bonus}</b><span>${info.type}</span>`; cell.append(wm) }
      }
      if (info.type && id) {
        const pip = document.createElement('span');
        if (match) { pip.className = 'pip' + (interactive && S.stamp === i ? ' stamp' : ''); pip.style.background = `var(--t-${info.type})`; pip.textContent = bonus }
        else { pip.className = 'pip off'; pip.style.borderColor = `var(--t-${info.type})`; pip.innerHTML = `<s>${bonus}</s>` }
        cell.append(pip);
      }
      cell.setAttribute('aria-label', label);
      if (interactive && !id) {
        const spots = [];
        B.pairs.forEach(pr => {
          if (pr.b === i && place[pr.a] && fc(place[pr.a]).slots[pr.sa]) spots.push(pr.sb);
          if (pr.a === i && place[pr.b] && fc(place[pr.b]).slots[pr.sb]) spots.push(pr.sa);
        });
        if (spots.length) cell.insertAdjacentHTML('beforeend', `<svg class="spots" viewBox="-0.8 -0.8 31.6 31.6" aria-hidden="true">${spots.map(k => `<rect data-k="${k}" x="${(k % 3) * 10 + .7}" y="${Math.floor(k / 3) * 10 + .7}" width="8.6" height="8.6" rx="1.4"/>`).join('')}</svg>`);
      }
      if (interactive) wireCell(cell, i, id);
      else if (id && bd.id === 'resBoard') {
        cell.tabIndex = 0; cell.setAttribute('role', 'button'); cell.classList.add('peek');
        cell.onclick = () => showBreakdown(i, null, place, rot);
        cell.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showBreakdown(i, null, place, rot) } };
      }
      if (interactive && S.floats[i]) { const f = document.createElement('span'); f.className = 'float' + (S.floats[i] < 0 ? ' down' : ''); f.textContent = S.floats[i] > 0 ? '+' + S.floats[i] : '−' + (-S.floats[i]); cell.append(f) }
      bd.append(cell);
    });
    const fmt = g => [g.plus ? '+' + g.plus : '', g.mult != null ? '×' + g.mult : ''].filter(Boolean).join('');
    const seen = new Set();
    res.gaps.forEach(g => {
      const key = g.gr + ',' + g.gc + fmt(g); seen.add(key);
      const fresh = interactive && !S.gaps.has(key);
      const el = document.createElement('div'); el.className = 'gap';
      el.style.gridRow = 2 * g.gr + 2; el.style.gridColumn = 2 * g.gc + 2;
      el.innerHTML = `<span class="gsum${fmt(g).length > 3 ? ' long' : ''}${fresh ? ' new' : ''}">${fmt(g)}</span>`;
      el.setAttribute('aria-hidden', 'true');
      bd.append(el);
    });
    if (interactive) { S.gaps = seen; applyPreview() }
  }

  // ---------- play ----------
  const inRound = () => S.phase === 'play';
  const tutStep = () => S.mode === 'tutorial' ? TUTORIAL[S.tut] : null;
  // The tutorial step that teaches turning waits until the card faces the right way.
  const needsTurn = () => { const st = tutStep(); return !!(st && st.turn && (S.rot[st.card] || 0) !== st.turn) };

  // Where a move would leave the board, without changing anything.
  function simulate(src, i) {
    const next = S.place.slice();
    if (src.from === 'roster') { next.forEach((x, k) => { if (x === src.id) next[k] = null }); next[i] = src.id }
    else if (src.i !== i) { next[i] = src.id; next[src.i] = S.place[i] || null }
    return next;
  }
  function scoreOf(place, rot = S.rot) { return ev(place, false, rot) }

  // Marks where the selected card can go and which numbers would touch.
  function applyPreview() {
    const cells = $('board').querySelectorAll('.cell');
    cells.forEach(c => { c.classList.remove('target', 'glow') });
    $('board').classList.toggle('previewing', !!S.sel);
    const step = tutStep();
    if (step && !needsTurn()) cells[step.cell].classList.add('glow');
    if (!S.sel || (step && step.reselect) || needsTurn()) return;
    cells.forEach((c, i) => {
      if (S.sel.from === 'cell' && S.sel.i === i) return;
      if (step && i !== step.cell) return;
      // Only a drag can swap, so full squares are marked only during one.
      if (S.place[i] && !(D && D.on)) return;
      c.classList.add('target');
      const held = face(S.sel.id);
      c.querySelectorAll('.spots rect').forEach(r => r.classList.toggle('hit', !!held.slots[r.dataset.k]));
    });
  }

  const gapKey = g => [g.gr, g.gc, g.plus, g.mult].join();
  const numText = sl => (sl.op === 'x' ? '×' : '+') + sl.v;
  // One plain sentence on why the score just moved.
  function explainMove(d, before, after, cell) {
    if (!d) return '';
    const head = (d > 0 ? '+' + d : '−' + (-d)) + (Math.abs(d) === 1 ? ' point. ' : ' points. ');
    const old = new Set(before.conns.map(gapKey)), fresh = after.conns.filter(g => !old.has(gapKey(g)));
    if (fresh.length) {
      const top = fresh.slice().sort((a, b) => (b.mult || 0) - (a.mult || 0) || b.plus - a.plus)[0];
      const got = top.plus && top.mult != null ? 'both' : top.mult != null ? '×' + top.mult : '+' + top.plus;
      const more = fresh.length > 1 ? ` Plus ${fresh.length - 1} more link${fresh.length > 2 ? 's' : ''}.` : '';
      return `${head}${numText(top.sa)} and ${numText(top.sb)} touch: both cards get ${got}!${more}`;
    }
    if (d < 0) {
      if (after.conns.length < before.conns.length) return head + 'A link was lost.';
      return head + (cell == null ? 'Card sent back to your hand.' : 'This spot scores less.');
    }
    const info = cell != null && S.P.board.cells[cell], ch = info && S.place[cell] && S.P.byId.get(S.place[cell]);
    if (ch && info.type && info.type === ch.type) return head + (E.isPlusSquare(info) ? `Color match: +${E.COLOR_PLUS}!` : 'Color match doubled it!');
    if (ch && info.type) return head + `That square needs a ${info.type} card for ${E.bonusText(info)}.`;
    if (S.place.every(Boolean)) return head + `All ${S.place.length} placed. Drag to swap or turn cards to improve, or tap Finish.`;
    return head + 'No link yet: move or turn it so its numbers touch another card’s.';
  }
  function commit(next, cell, rot = S.rot, keep = null) {
    const before = ev(S.place, true), prevById = {};
    S.place.forEach((id, i) => { if (id) prevById[id] = before.per[i].score });
    const starsBefore = starsOf(before.total, S.par);
    // Looks only: which card just landed (for its ×2 stamp) and that this render follows a move (for sparkles).
    S.stamp = cell != null && next[cell] && next[cell] !== S.place[cell] ? cell : -1; S.moved = true;
    S.hist.push({ place: S.place, rot: S.rot }); S.place = next; S.rot = rot; S.sel = keep; S.viewBest = false; S.pop = S.last = cell == null ? -1 : cell;
    const res = ev(next, true), d = res.total - before.total;
    S.floats = {};
    next.forEach((id, i) => { if (id) { const dd = res.per[i].score - (prevById[id] || 0); if (dd) S.floats[i] = dd } });
    const st = starsOf(res.total, S.par);
    S.starUp = st > starsBefore && S.mode !== 'tutorial';
    S.flash = explainMove(d, before, res, cell) + (st > starsBefore && S.mode !== 'tutorial' ? ` ★ ${TIER[st]}!` : '');
    buzz(st > starsBefore ? [20, 50, 20, 50, 40] : res.conns.length > before.conns.length ? [12, 40, 18] : 8);
    changed();
    if (S.mode === 'tutorial') tutAdvance();
  }
  // The highest-scoring board of this round, so the player can experiment and come back to it.
  function noteTop() {
    if (S.mode === 'tutorial' || S.viewBest) return;
    const score = scoreOf(S.place);
    if (S.top && score <= S.top.score) return;
    S.top = { score, place: S.place.slice(), rot: Object.assign({}, S.rot) };
    if (S.mode === 'daily') LS.set('sf-top-' + S.P.day, { score, enc: E.encode(S.top.place, S.top.rot) });
  }
  const belowTop = () => !!(S.top && S.mode !== 'tutorial' && !S.viewBest && S.top.score > scoreOf(S.place));
  function useTop() { S.place = S.top.place.slice(); S.rot = Object.assign({}, S.top.rot) }
  function restoreBest() {
    if (!belowTop() || !inRound()) return;
    const score = S.top.score;
    commit(S.top.place.slice(), null, Object.assign({}, S.top.rot));
    S.flash = `Back to your best board: ${score} points.`; paintStatus();
  }
  function changed() {
    noteTop();
    if (S.mode === 'daily') {
      LS.set('sf-place-' + S.P.day, E.encode(S.place, S.rot));
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => api({ action: 'save', day: S.P.day, placement: E.encode(S.place, S.rot) }).catch(() => { }), 1500);
    }
    renderPlay();
  }
  let saveTimer = null;
  const select = sel => { S.sel = sel; S.flash = ''; renderPlay() };
  const toHand = i => { const next = S.place.slice(); next[i] = null; commit(next) };
  // Turns a card a quarter clockwise. A placed card's turn counts as a move (and can be undone);
  // a card still in the hand just faces a new way, ready to place.
  function turnCard(id, i) {
    const rot = Object.assign({}, S.rot, { [id]: ((S.rot[id] || 0) + 1) % 4 });
    S.spin = id;
    if (i != null) return commit(S.place.slice(), i, rot, S.sel);
    S.rot = rot; S.flash = ''; buzz(6); renderPlay();
  }
  function turnSel() {
    const sel = S.sel; if (!sel || !inRound()) return;
    const step = tutStep(); if (step && !needsTurn()) return nudge();
    turnCard(sel.id, sel.from === 'cell' ? sel.i : null);
  }

  // A tap turns a card; only a drag moves one. Keyboard players pick a card up with Enter instead.
  function wireCell(cell, i, id) {
    cell.tabIndex = 0; cell.setAttribute('role', 'button');
    if (S.sel && S.sel.from === 'cell' && S.sel.i === i) cell.classList.add('sel');
    if (S.pop === i) cell.classList.add('pop');
    if (id) armDrag(cell, { from: 'cell', i, id });
    cell.addEventListener('click', e => { e.stopPropagation(); cellTap(i) });
    cell.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cellKey(i) } };
  }
  function nudge() {
    buzz([25, 40, 25]);
    document.querySelectorAll('.glow').forEach(el => { el.classList.remove('nudge'); void el.offsetWidth; el.classList.add('nudge') });
  }
  function cellTap(i) {
    if (!inRound()) return;
    if (tutStep()) return nudge();
    if (S.viewBest) { if (S.place[i]) showBreakdown(i); return }
    S.sel = null;
    if (!S.place[i]) { S.flash = 'Drag a card here from your hand.'; return renderPlay() }
    turnCard(S.place[i], i);
  }
  function handTap(id) {
    if (!inRound()) return;
    const step = tutStep();
    if (step && (id !== step.card || !needsTurn())) return nudge();
    S.sel = null; turnCard(id);
  }
  function cellKey(i) {
    if (!inRound()) return;
    const step = tutStep();
    if (step && step.reselect) { if (i === step.cell) showBreakdown(i, endTutorial); else nudge(); return }
    if (S.sel) {
      if (step && i !== step.cell) return nudge();
      if (S.sel.from === 'cell' && S.sel.i === i) return turnSel();
      if (needsTurn()) return nudge();
      if (!S.place[i]) return commit(simulate(S.sel, i), i);
    }
    if (step) return nudge();
    if (S.place[i]) return select({ from: 'cell', i, id: S.place[i] });
    S.flash = 'Pick a card from your hand first.'; paintStatus();
  }
  function rosterKey(id) {
    if (!inRound()) return;
    const step = tutStep();
    if (step && id !== step.card) return nudge();
    if (S.sel && S.sel.from === 'roster' && S.sel.id === id) return turnSel();
    select({ from: 'roster', id });
  }

  // Drag with mouse or finger. A press that doesn't travel stays a plain tap.
  let D = null, swallowClick = false;
  function armDrag(el, src) {
    el.addEventListener('pointerdown', e => {
      if (e.button || !inRound()) return;
      D = { src, el, pid: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), on: false, over: null };
    });
  }
  function dropTarget(x, y) {
    const el = document.elementFromPoint(x, y);
    return el ? el.closest('#board .cell, #tray') : null;
  }
  document.addEventListener('pointermove', e => {
    if (!D || e.pointerId !== D.pid) return;
    if (!D.on) {
      if (Math.hypot(e.clientX - D.x, e.clientY - D.y) < 10) return;
      if (tutStep() && (D.src.id !== tutStep().card || needsTurn())) { D = null; return nudge() }
      D.on = true; S.sel = D.src; S.flash = ''; buzz(6);
      D.el.classList.add('lifted');
      const g = $('dragGhost'), box = D.el.getBoundingClientRect(), size = box.width;
      D.cx = box.left + size / 2; D.cy = box.top + box.height / 2;
      g.innerHTML = D.el.querySelector('svg.cardsvg').outerHTML;
      g.style.width = g.style.height = size + 'px'; g.dataset.size = size; g.hidden = false;
      applyPreview(); paintStatus();
    }
    const g = $('dragGhost'), size = Number(g.dataset.size);
    // A placed card moves exactly as far as the finger does, so a wobbly tap can't reach the next square.
    // A card from the hand is held above the finger so it stays visible.
    const placed = D.src.from === 'cell';
    const x = placed ? D.cx + e.clientX - D.x : e.clientX;
    const y = placed ? D.cy + e.clientY - D.y : e.clientY - (e.pointerType === 'touch' ? size * .6 : 0);
    g.style.transform = `translate(${x - size / 2}px,${y - size / 2}px)`;
    const over = dropTarget(x, y) || dropTarget(e.clientX, e.clientY);
    if (over !== D.over) { if (D.over) D.over.classList.remove('droppable'); if (over && over.classList.contains('cell')) over.classList.add('droppable'); D.over = over }
  });
  function endDrag(drop) {
    const d = D; D = null;
    if (!d) return;
    // Holding a card still, then letting go, shows its sums without turning it.
    if (!d.on) {
      if (!drop || performance.now() - d.t < 450) return;
      swallowClick = true; setTimeout(() => { swallowClick = false }, 60);
      const step = tutStep();
      if (d.src.from !== 'cell' || !inRound()) return;
      if (!step) return showBreakdown(d.src.i);
      if (step.reselect && d.src.i === step.cell) showBreakdown(d.src.i, endTutorial);
      return;
    }
    $('dragGhost').hidden = true; swallowClick = true; setTimeout(() => { swallowClick = false }, 60);
    const over = d.over; S.sel = null;
    if (!drop || !over || !inRound()) return renderPlay();
    if (over.id === 'tray') return d.src.from === 'cell' ? toHand(d.src.i) : renderPlay();
    const i = Number(over.dataset.i);
    if (tutStep() && (i !== tutStep().cell || needsTurn())) return renderPlay();
    if (d.src.from === 'cell' && d.src.i === i) return renderPlay();
    commit(simulate(d.src, i), i);
  }
  document.addEventListener('pointerup', e => { if (D && e.pointerId === D.pid) endDrag(true) });
  document.addEventListener('pointercancel', e => { if (D && e.pointerId === D.pid) endDrag(false) });
  document.addEventListener('click', e => { if (swallowClick) { e.stopPropagation(); e.preventDefault(); swallowClick = false } }, true);

  let shown = 0, raf = null;
  function animateTotal(to) {
    const el = $('total'); cancelAnimationFrame(raf);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { shown = to; el.textContent = to; return }
    const from = shown, t0 = performance.now();
    const step = t => { const k = Math.min(1, (t - t0) / 200); shown = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3))); el.textContent = shown; if (k < 1) raf = requestAnimationFrame(step) };
    raf = requestAnimationFrame(step);
  }

  function renderPlay() {
    if (D && D.on) return;
    const res = ev(S.place, true);
    drawBoard($('board'), S.place, res, inRound());
    S.pop = -1; S.floats = {}; S.stamp = -1;
    const moved = S.moved, starUp = moved && S.starUp; S.moved = S.starUp = false;
    if (moved) [...document.querySelectorAll('#board .gsum.new')].slice(0, 3).forEach(g => fx('burst', g, { palette: FX_GOLD }));
    const placed = new Set(S.place.filter(Boolean));
    const step = tutStep();
    const tg = $('trayGrid'); tg.innerHTML = '';
    // Every card keeps its spot, so the tray never shifts under a finger.
    S.P.chars.forEach(ch => {
      if (placed.has(ch.id)) { const g = document.createElement('div'); g.className = 'bslot'; tg.append(g); return }
      const el = document.createElement('button'); el.type = 'button'; el.className = 'bcard';
      el.setAttribute('aria-label', describeCard(face(ch.id)));
      const isSel = S.sel && S.sel.from === 'roster' && S.sel.id === ch.id;
      el.setAttribute('aria-pressed', !!isSel);
      if (isSel) el.classList.add('sel');
      if (step && !S.sel && step.card === ch.id) el.classList.add('glow');
      el.innerHTML = cardSvg(face(ch.id));
      if (S.spin === ch.id) el.classList.add('spin');
      el.addEventListener('click', e => { e.stopPropagation(); handTap(ch.id) });
      el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); rosterKey(ch.id) } });
      el.addEventListener('keyup', e => { if (e.key === ' ') e.preventDefault() });
      armDrag(el, { from: 'roster', id: ch.id });
      tg.append(el);
    });
    S.spin = null;
    animateTotal(res.total);
    const stars = S.viewBest ? 0 : starsOf(res.total, S.par);
    $('stars').innerHTML = S.viewBest ? '' : starHtml(stars, starUp);
    if (starUp) {
      const m = $('meter').parentNode; m.classList.remove('shine'); void m.offsetWidth; m.classList.add('shine');
      fx('burst', $('stars').querySelector('.newstar'), { palette: FX_GOLD });
    }
    $('stars').setAttribute('aria-label', `${stars} of 5 stars`);
    $('nextStar').textContent = step ? 'Your score' : S.viewBest ? 'Our best board' : stars >= 5
      ?(res.total > S.par ? 'You beat our best board!' : res.total === S.par ? 'You matched our best board!' : `Our best board: ${S.par}`)
      : `Next ★ at ${starScore(stars + 1, S.par)}`;
    $('meter').style.width = (S.viewBest ? 0 : meterPos(res.total, S.par)) + '%';
    const fb = $('finishBtn');
    fb.textContent = S.mode === 'tutorial' ? 'Skip' : 'Finish';
    fb.classList.toggle('ready', S.mode !== 'tutorial' && placed.size === S.place.length);
    paintStatus();
  }

  // The line between board and tray: one instruction or result at a time.
  function paintStatus() {
    const dragging = !!(D && D.on);
    const msg = $('statusMsg'), act = $('statusActions');
    const placedN = S.place.filter(Boolean).length, sel = S.sel, step = tutStep();
    let text = '', gain = false;
    act.innerHTML = ''; act.classList.remove('full');
    const addBtn = (label, fn, aria, cls) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'btn small' + (cls ? ' ' + cls : ''); b.textContent = label;
      if (aria) b.setAttribute('aria-label', aria);
      b.onclick = e => { e.stopPropagation(); fn() }; act.append(b);
    };
    if (!inRound()) text = S.timeUp ? (S.restored ? `Time's up! Your best board (${scoreOf(S.place)}) counts.` : "Time's up!") : '';
    else if (step) {
      text = needsTurn() ? step.turnText : step.pick;
      if (step.reselect) addBtn('Why?', () => showBreakdown(step.cell, endTutorial), 'Why this score?', 'glow');
    }
    else if (dragging) text = sel.from === 'cell' ? 'Drop it on a square to move or swap, or on your hand to take it back.' : 'Drop it on a square. Numbers show what you’d gain or lose.';
    else if (sel && sel.from === 'roster') {
      text = 'Press Enter on an empty square. R turns the card.';
      addBtn('↻ Turn', turnSel, 'Turn card');
    }
    else if (sel && sel.from === 'cell') {
      const res = ev(S.place, true);
      act.classList.add('full');
      addBtn('↻ Turn', turnSel, 'Turn card');
      addBtn('Why ' + res.per[sel.i].score + '?', () => showBreakdown(sel.i));
      addBtn('To hand', () => toHand(sel.i), 'Back to hand');
    }
    else if (S.flash) { text = S.flash; gain = S.flash[0] === '+' }
    else if (!placedN) text = 'Drag a card onto a square. Tap any card to turn it.';
    else if (placedN < S.place.length) text = `${placedN} of ${S.place.length} placed. Yellow spots show where numbers would link.`;
    else text = 'Board full! Tap to turn, drag to swap, or tap Finish.';
    msg.textContent = text; msg.classList.toggle('gain', gain); msg.hidden = !text;
    if (inRound() && !step && !dragging && !sel) {
      if (S.last >= 0 && S.place[S.last]) { const i = S.last; addBtn('Why ' + ev(S.place, true).per[i].score + '?', () => showBreakdown(i), 'Why this card scores what it does') }
      if (S.hist.length) addBtn('↶', undo, 'Undo last move');
      // Always shown, so players know it's there; it only works once the board has dropped below its best.
      if (S.top && S.mode !== 'tutorial') {
        const can = belowTop();
        addBtn('★ ' + S.top.score, restoreBest, can ? `Restore your best board this round: ${S.top.score} points` : `Your best board this round: ${S.top.score} points. You're on it now.`, 'best');
        act.lastChild.disabled = !can;
        act.lastChild.title = can ? 'Go back to your best board' : 'You’re on your best board';
      }
    }
  }
  function undo() { if (!S.hist.length) return; const h = S.hist.pop(); S.place = h.place; S.rot = h.rot; S.sel = null; S.last = -1; S.flash = ''; S.viewBest = false; changed() }

  // Tap empty space, tray included, to let go. Sending a card back takes a drag or the To hand button.
  // A long press is a drag here, never the browser's copy/save menu.
  $('playScreen').addEventListener('contextmenu', e => e.preventDefault());
  $('tray').onclick = () => { if (inRound() && !tutStep() && S.sel) select(null) };
  $('playMain').onclick = () => { if (inRound() && !tutStep() && S.sel) select(null) };
  document.addEventListener('keydown', e => {
    if (sheetOpen() || !S.sel || !inRound()) return;
    if (e.key === 'Escape' && !tutStep()) select(null);
    if (e.key === 'r' || e.key === 'R') turnSel();
  });

  // Sizes the board and tray to fill the screen exactly, on any phone or window.
  function fit() {
    const scr = $('playScreen'); if (scr.hidden) return;
    const W = scr.clientWidth, H = scr.clientHeight - scr.querySelector('.playbar').offsetHeight;
    const B = S.P ? S.P.board : { w: 3, h: 2 };
    const wide = W >= 560 && W > H * 1.15;
    // On a narrow phone the board is width-bound, so slimmer strips between squares buy bigger cards.
    const G = wide ? 1 : .6, BW = 3 * B.w + G * (B.w - 1), BH = 3 * B.h + G * (B.h - 1);
    const rows = Math.ceil(((S.P && S.P.chars.length) || 8) / 4), STATUS = 56, GAP = 6, PAD = wide ? 16 : 10;
    scr.classList.toggle('wide', wide);
    let u, tc, lift = 0;
    if (wide) {
      u = Math.min((H - PAD) / BH, (W * .55) / BW, 52);
      tc = Math.min((W - u * BW - 3 * GAP - 56) / 4, (H - STATUS - (rows - 1) * GAP - PAD) / rows, 120);
    } else {
      // The board is short (7 units tall), so the hand can take up to 45% of the height.
      tc = Math.min((W - 16 - 3 * GAP) / 4, ((H - STATUS) * .45 - (rows - 1) * GAP - 8) / rows, 120);
      const tray = rows * tc + (rows - 1) * GAP + 8;
      u = Math.min((W - PAD) / BW, (H - STATUS - tray - PAD) / BH, 56);
      // Most spare height goes above the board, so it sits nearer the hand and the thumb travels less.
      const spare = H - STATUS - tray - PAD - Math.floor(u) * BH;
      lift = Math.max(0, Math.min(spare * .3, 90));
    }
    $('boardArea').style.paddingBottom = wide ? '' : (5 + Math.floor(lift)) + 'px';
    scr.classList.toggle('lowboard', !wide);
    scr.style.setProperty('--u', Math.floor(u) + 'px');
    scr.style.setProperty('--g', Math.floor(u * G) + 'px');
    scr.style.setProperty('--tc', Math.floor(tc) + 'px');
  }
  addEventListener('resize', fit);
  addEventListener('orientationchange', fit);
  // Web fonts arrive after first paint and can change the top bar's height.
  if (document.fonts) document.fonts.ready.then(fit);

  // ---------- phone back button ----------
  // While a board or sheet is open, Back closes the sheet or asks before leaving the board, instead of leaving the site.
  let backArmed = false, skipPop = false;
  function armBack() { if (backArmed) return; try { history.pushState({ sixfold: 1 }, ''); backArmed = true } catch (_) { } }
  // Drops our extra history entry once nothing needs it, a tick later so a sheet that opens a board can keep it.
  function unwindBack() {
    setTimeout(() => { if (!backArmed || sheetOpen() || !$('playScreen').hidden) return; backArmed = false; skipPop = true; history.back() }, 0);
  }
  addEventListener('popstate', () => {
    if (skipPop) { skipPop = false; return }
    backArmed = false;
    if (sheetOpen()) { dismissSheet(); if (!$('playScreen').hidden) armBack(); return }
    if (!$('playScreen').hidden && inRound()) { if (D) endDrag(false); $('finishBtn').click() }
  });

  // ---------- sheet ----------
  let sheetBack = null, sheetDismiss = null;
  const sheetOpen = () => !$('sheet').hidden;
  function openSheet({ title, body, actions = [], onDismiss = null }) {
    sheetBack = document.activeElement; sheetDismiss = onDismiss;
    $('sheetTitle').textContent = title; $('sheetBody').innerHTML = body; $('sheetBody').scrollTop = 0;
    const box = $('sheetActions'); box.innerHTML = '';
    actions.forEach(a => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'btn big-btn' + (a.primary ? ' primary' : ''); b.textContent = a.label;
      b.onclick = () => { closeSheet(); a.fn && a.fn() };
      box.append(b);
    });
    $('sheet').hidden = false; armBack();
    (box.querySelector('.primary') || $('sheetCard')).focus();
  }
  function closeSheet() { $('sheet').hidden = true; if ($('playScreen').hidden) unwindBack(); if (sheetBack && sheetBack.focus && document.contains(sheetBack)) sheetBack.focus(); sheetBack = null }
  function dismissSheet() { const f = sheetDismiss; closeSheet(); f && f() }
  $('sheetX').onclick = dismissSheet;
  $('sheet').onclick = e => { if (e.target === $('sheet')) dismissSheet() };
  document.addEventListener('keydown', e => {
    if (!sheetOpen()) return;
    if (e.key === 'Escape') dismissSheet();
    if (e.key === 'Tab') {
      const f = [...$('sheetCard').querySelectorAll('button,input')].filter(x => !x.disabled);
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === $('sheetCard'))) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
  });
  function toast(text) {
    const t = $('toast'); t.textContent = text; t.hidden = false;
    clearTimeout(t._t); t._t = setTimeout(() => { t.hidden = true }, 2200);
  }

  // ---------- how to play ----------
  const P_ = v => ({ op: '+', v }), X_ = v => ({ op: 'x', v });
  function miniCard(type, slots) { const s = Array(9).fill(null); s[4] = { op: 'total' }; Object.keys(slots).forEach(k => s[k] = slots[k]); return { id: type, type, slots: s, name: type } }
  function pairHtml(a, b, badge, totals) {
    return `<div class="pair"><div class="pc">${cardSvg(a, { linked: new Set([5]), total: totals && totals[0] })}</div><span class="gsum">${badge}</span><div class="pc">${cardSvg(b, { linked: new Set([3]), total: totals && totals[1] })}</div></div>`;
  }
  function howToHtml() {
    const clock = S.mode === 'daily' && S.phase === 'play' ? '<p class="note-clock">The clock keeps running while you read.</p>' : '';
    return `${clock}<div class="howstep"><p><b>Drag cards onto the squares.</b> Drag one card onto another to swap them. Use 6 of your 8 cards. Each card scores its big number, which starts as its + numbers added up.</p></div>
    <div class="howstep">${pairHtml(miniCard('blue', { 5: P_(3), 1: P_(2) }), miniCard('pink', { 3: P_(2), 7: P_(4) }), '+5', [10, 11])}<p><b>When two numbers touch, both cards get both.</b> +3 and +2 give each card +5 more, on top of its own numbers.</p></div>
    <div class="howstep">${pairHtml(miniCard('gold', { 5: P_(2), 7: P_(3) }), miniCard('purple', { 3: X_(3), 1: P_(2) }), '+2×3', [21, 12])}<p><b>× multiplies, after all the +.</b> ×2 and ×3 make ×6, whether they touch or both land on one card, so stack them.</p></div>
    <div class="howstep"><p><b>Tap a card to turn it</b> a quarter, in your hand or on the board, to line up numbers. Press and hold a placed card to see its sums.</p></div>
    <div class="howstep"><div class="chips"><span class="chip" style="border-color:var(--t-blue)">${icon('blue')} Blue card on a blue square: ×2</span><span class="chip" style="border-color:var(--t-gold)">${icon('gold')} Gold card on a +20 gold square: +20</span></div><p>A +20 square adds 20 after all the ×, so it suits a low-scoring card. A crossed-out bonus means the color doesn’t match.</p></div>
    <div class="howstep"><p><b>Stars come from your score.</b> The next target is at the top. One puzzle a day: 3 minutes, one try, same cards for everyone.</p></div>`;
  }
  function showHelp() {
    const actions = [{ label: 'Got it', primary: true }];
    if (!(S.mode === 'daily' && S.phase === 'play')) actions.push({ label: 'Show me: quick tutorial', fn: startTutorial });
    openSheet({ title: 'How to play', body: howToHtml(), actions });
  }
  $('helpBtn').onclick = showHelp; $('startHelp').onclick = showHelp; $('resHelp').onclick = showHelp;

  const SIDE_WORD = ['above left', 'above', 'above right', 'left', '', 'right', 'below left', 'below', 'below right'];
  function showBreakdown(i, onClose, place = S.place, rot = S.rot) {
    const res = ev(place, true, rot);
    const ch = face(place[i], rot), p = res.per[i], cell = S.P.board.cells[i], inc = res.inc[i];
    const match = E.colorMatch(cell, ch);
    const row = (lbl, val, cls, note, extra) => `<div class="info-row${extra ? ' ' + extra : ''}"><span>${lbl}${note ? ` <span class="note">${note}</span>` : ''}</span><span class="v ${cls || ''}">${val}</span></div>`;
    const links = new Map();
    inc.forEach(e => { if (!links.has(e.from)) links.set(e.from, []); links.get(e.from).push(e) });
    const linkRow = (es, from) => {
      const other = face(place[from], rot), dir = es[0].dir;
      const val = es.map(e => (e.op === 'x' ? '×' : '+') + e.v).join(' ');
      return row(`${numText(ch.slots[dir])} and ${numText(other.slots[8 - dir])}`, val, es.some(e => e.op === '+') ? 'l' : 'm', `(${other.type} card ${SIDE_WORD[dir]})`);
    };
    const chain = [...inc.filter(e => e.op === 'x').map(e => e.v), ...(p.cm > 1 ? [p.cm] : [])];
    const plusSum = inc.filter(e => e.op === '+').reduce((a, e) => a + e.v, 0);
    const sum = plusSum ? `(${E.ownTotal(ch)} + ${plusSum})` : String(E.ownTotal(ch));
    const flat = p.flat ? ` + ${p.flat}` : '';
    let h = chain.length || plusSum || flat ? `<p class="formula">${[sum, ...chain].join(' × ')}${flat} = ${p.score}</p>` : '';
    h += '<div class="rows">' + row('Card’s + numbers', E.ownTotal(ch));
    links.forEach((es, from) => h += linkRow(es, from));
    if (cell.type && !match) h += row('Color square', '—', '', 'needs a ' + cell.type + ' card');
    if (p.cm > 1) h += row('Color match', '×' + p.cm, 'm');
    if (p.flat) h += row('Color match', '+' + p.flat, 'l', 'added last');
    h += row('Score', p.score, '', '', 'tot') + '</div>';
    if (!inc.length) h += `<p class="info-empty">No links yet. Put a card next to this one so their numbers face each other.</p>`;
    openSheet({ title: `${ch.type[0].toUpperCase() + ch.type.slice(1)} card: ${p.score}`, body: h, actions: [{ label: 'Got it', primary: true, fn: onClose }], onDismiss: onClose });
  }

  // ---------- modes ----------
  function enterRound(mode, place, rot = {}, top = null) {
    S.top = top; S.mode = mode; S.phase = 'play'; S.finishing = false; S.sel = null; S.hist = []; S.flash = ''; S.pop = S.last = -1;
    S.place = place; S.rot = rot; S.spin = null; S.gaps = new Set(); S.floats = {}; S.warned = false; S.viewBest = false; shown = 0;
    $('playScreen').classList.remove('locked', 'danger');
    $('playScreen').classList.toggle('tut', mode === 'tutorial');
    const c = $('clock'); clearInterval(tick);
    c.classList.remove('warn'); c.classList.toggle('label', mode !== 'daily');
    if (mode !== 'daily') c.textContent = mode === 'tutorial' ? 'Tutorial' : 'Practice';
    noteTop();
    showOnly('playScreen'); renderPlay();
    if (mode === 'daily') startClock();
  }

  // Board squares: 0 1 2 on top, 3 4 5 below. Gold square at 4.
  const TUTORIAL = [
    { card: 't1', cell: 1, pick: 'A card scores its big number: its + numbers added up. Drag the glowing card to the glowing square.' },
    { card: 't2', cell: 2, pick: 'When numbers touch, both cards get both: +3 and +2 gave each card +5! Drag the next card to the glowing square.' },
    { card: 't3', cell: 4, turn: 1, turnText: 'Pink jumped from 11 to 26! Gold’s +2 points left, but pink is above it. Tap the gold card to turn it.', pick: 'Now it points up. A card on its own color scores double: drag it to the gold square.' },
    { cell: 1, reselect: true, pick: 'That’s the scoring! Tap Why? to see how pink made 34.' }
  ];
  function startTutorial() {
    const cards = [
      Object.assign(miniCard('blue', { 5: P_(3), 7: P_(2) }), { id: 't0' }),
      Object.assign(miniCard('pink', { 3: P_(2), 5: P_(2), 7: P_(2) }), { id: 't1' }),
      Object.assign(miniCard('purple', { 3: X_(2), 1: P_(2) }), { id: 't2' }),
      Object.assign(miniCard('gold', { 3: P_(2), 5: P_(2) }), { id: 't3' })
    ];
    const board = E.makeBoard(1);
    board.cells.forEach(c => { c.type = null; c.bonus = 'x' });
    board.cells[4].type = 'gold';
    S.P = { day: 0, seed: 1, chars: cards, board, byId: new Map(cards.map(c => [c.id, c])) };
    S.par = 76; S.best = null; S.tut = 0;
    const place = new Array(board.cells.length).fill(null); place[0] = 't0';
    enterRound('tutorial', place);
  }
  function tutAdvance() {
    S.tut++; S.flash = ''; renderPlay();
  }
  function endTutorial() {
    LS.set('sf-tutorial', 1);
    openSheet({
      title: S.tut < TUTORIAL.length - 1 ? 'Tutorial skipped' : 'That’s the game!',
      body: `<p>A real board has 8 cards and 6 squares, and good scores reach the hundreds, and big × links can push past a thousand. A card with ×2 and ×3 links gets ×6, so stacking × earns the most stars. Tap a card to turn it, and drag cards to place, swap or send them back. Press and hold a placed card to see its sums.</p><p>Today’s puzzle is one try, on a 3-minute clock that can’t be paused. Practice is free.</p>`,
      actions: todayActions('Play today’s puzzle · 3:00').concat({ label: 'Practice first (no clock)', fn: startPractice }),
      onDismiss: () => { S.P = null; boot() }
    });
  }
  function startPractice() {
    const day = practiceDay || 100000 + Math.floor(Math.random() * 9000);
    usePuzzle(E.puzzle(day)); nextPractice();
    enterRound('practice', new Array(E.CELLS).fill(null));
  }
  function finishPractice() {
    if (S.viewBest) { const h = S.hist.pop(); S.place = h.place; S.rot = h.rot; S.viewBest = false; S.flash = ''; renderPlay() }
    const total = scoreOf(S.place), st = starsOf(total, S.par), left = S.place.filter(x => !x).length;
    openSheet({
      title: 'Practice board',
      body: `<div class="summary"><div class="stars">${starHtml(st)}</div><b>${TIER[st]}</b><div class="big">${total}</div><p class="fine">Best we found: ${S.par}</p></div>${left ? `<p>You still have ${left} empty square${left > 1 ? 's' : ''}, and every card adds points.</p>` : ''}`,
      actions: todayActions(LS.get('sf-rec-' + todayNum(), null) === 'done' ? 'See today’s results' : 'Play today’s puzzle · 3:00')
        .concat({ label: 'New practice board', fn: startPractice }, { label: 'See the best board', fn: () => { S.hist.push({ place: S.place, rot: S.rot }); S.place = S.best.place.slice(); S.rot = Object.assign({}, S.best.rot); S.sel = null; S.last = -1; S.viewBest = true; S.flash = `The best board we found: ${S.par} points. ↶ goes back to yours.`; renderPlay() } }, { label: 'Keep playing' })
    });
  }
  const todayActions = label => [{ label, primary: true, fn: goToday }];
  // Starts today's round, or returns to it if it's already underway or finished.
  function goToday() {
    S.mode = 'daily'; S.P = null;
    const today = todayNum();
    if (LS.get('sf-rec-' + today, null)) return boot();
    loadDay(today); showStart(today); startDaily();
  }
  $('finishBtn').onclick = () => {
    if (S.mode === 'tutorial') { S.sel = null; endTutorial(); return }
    if (S.mode === 'practice') return finishPractice();
    const left = S.place.filter(x => !x).length, total = scoreOf(S.place), st = starsOf(total, S.par);
    openSheet({
      title: `Finish with ${total} points?`,
      body: `<p>${left ? `You still have ${left} empty square${left > 1 ? 's' : ''}, and every card adds points. ` : ''}${st < 5 ? `Next star at ${starScore(st + 1, S.par)}. ` : ''}You only get one round a day.</p>`,
      actions: [{ label: 'Keep playing', primary: true }]
        .concat(belowTop() ? [{ label: `Finish with my best: ${S.top.score}`, fn: () => { useTop(); finish() } }] : [])
        .concat({ label: `Finish now with ${total}`, fn: () => finish() })
    });
  };

  // ---------- clock ----------
  let tick = null;
  const serverNow = () => Date.now() + S.offset;
  function startClock() {
    clearInterval(tick);
    const upd = () => {
      const left = S.deadline - serverNow();
      $('clock').textContent = mmss(left);
      $('clock').classList.toggle('warn', left <= 30000);
      $('playScreen').classList.toggle('danger', left <= 10000 && left > 0);
      if (left <= 30000 && left > 0 && !S.warned) { S.warned = true; buzz(150); S.flash = '30 seconds left!'; paintStatus(); setTimeout(() => { if (S.flash === '30 seconds left!') { S.flash = ''; paintStatus() } }, 3000) }
      if (left <= 0) { clearInterval(tick); finish(true) }
    };
    upd(); tick = setInterval(upd, 250);
  }
  // Keep the server's copy current if the player switches away mid-round.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !$('playScreen').hidden) keepAwake(true);
    if (document.visibilityState === 'hidden' && S.phase === 'play' && S.mode === 'daily') beacon({ action: 'save', day: S.P.day, placement: E.encode(S.place, S.rot) });
  });

  function enterPlay(j) {
    loadDay(j.day);
    S.deadline = j.deadline; S.offset = j.now - Date.now();
    const enc = E.cleanPlacement(LS.get('sf-place-' + j.day, null)) || E.cleanPlacement(j.place);
    const b = enc ? E.decode(enc) : blankBoard();
    const t = LS.get('sf-top-' + j.day, null), tenc = t && E.cleanPlacement(t.enc);
    let top = null;
    if (tenc) { const d = E.decode(tenc); top = { score: scoreOf(d.place, d.rot), place: d.place, rot: d.rot } }
    enterRound('daily', b.place, b.rot, top);
  }

  async function finish(timeUp) {
    if (S.finishing) return;
    S.finishing = true; S.timeUp = timeUp === true; clearInterval(tick); clearTimeout(saveTimer);
    if (D) { D = null; $('dragGhost').hidden = true }
    if (sheetOpen()) closeSheet();
    // When the clock runs out, the round ends on the player's best board, not wherever they left it.
    S.restored = false;
    if (S.timeUp && belowTop()) { useTop(); S.restored = true; LS.set('sf-place-' + S.P.day, E.encode(S.place, S.rot)) }
    S.phase = 'locked'; $('playScreen').classList.add('locked'); $('playScreen').classList.remove('danger'); renderPlay();
    const day = S.P.day, placement = E.encode(S.place, S.rot);
    // Let the player see the clock hit zero and their final board before moving on.
    if (timeUp === true) await new Promise(r => setTimeout(r, 1500));
    const send = async (tries) => {
      try {
        const j = await api({ action: 'submit', day, placement });
        LS.set('sf-rec-' + day, 'done'); showResults(j);
      } catch (err) {
        if (tries > 1) { await new Promise(r => setTimeout(r, 1500)); return send(tries - 1) }
        wait("Couldn't reach the server to submit your board. It's saved, and your score counts once you're back online.", () => { wait('Submitting…'); send(3) });
      }
    };
    wait('Submitting your board…'); send(3);
  }

  // ---------- results ----------
  function noteStats(j) {
    const st = LS.get('sf-stats', { last: 0, streak: 0, played: 0, best: 0 });
    if (st.last === j.day || !(j.you || {}).score) return st;
    st.streak = st.last === j.day - 1 ? st.streak + 1 : 1;
    st.last = j.day; st.played++;
    st.best = Math.max(st.best, starsOf((j.you || {}).score || 0, S.par));
    LS.set('sf-stats', st);
    return st;
  }
  function showResults(j) {
    S.mode = 'daily'; loadDay(j.day);
    S.phase = 'done'; S.results = j; S.resTab = 'you'; S.reveal = true;
    showOnly('resultsScreen'); renderResults(); startNextClock();
  }
  const yourBoard = you => { const enc = E.cleanPlacement(you && you.place); return enc ? E.decode(enc) : blankBoard() };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function renderResults() {
    const j = S.results, you = j.you || {};
    const stars = starsOf(you.score, S.par);
    const st = noteStats(j);
    $('resStats').textContent = st.played ? `🔥 ${st.streak} day streak · ${st.played} played · best ${'★'.repeat(st.best) || '0★'}` : '';
    const mine = yourBoard(you), yours = ev(mine.place, true, mine.rot);
    $('resMeta').textContent = `#${j.day} · ${prettyDate(j.day)}`;
    // The first showing plays a short reveal; later redraws (refresh, name, tabs) don't repeat it.
    const reveal = !!S.reveal, deal = reveal || !!S.deal; S.reveal = S.deal = false;
    document.querySelector('#resultsScreen .score-card').classList.toggle('reveal', reveal);
    $('resStars').innerHTML = starHtml(stars, false, true); $('resStars').setAttribute('aria-label', `${stars} of 5 stars`);
    $('resTier').textContent = TIER[stars];
    $('resScore').textContent = you.score;
    if (reveal && typeof you.score === 'number' && you.score > 0 && !calm.matches) {
      const el = $('resScore'), to = you.score, t0 = performance.now() + 350;
      const step = t => { const k = Math.max(0, Math.min(1, (t - t0) / 900)); el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(step) };
      el.textContent = 0; requestAnimationFrame(step);
    }
    if (reveal && stars >= 4) setTimeout(() => {
      if ($('resultsScreen').hidden) return;
      fx('confetti', $('resScore'), { palette: FX_PARTY });
      if (stars >= 5) setTimeout(() => fx('firework', $('resStars'), { palette: FX_SKY }), 450);
    }, 850);
    $('resNote').textContent = !you.score ? 'No cards placed this time. Practice now, and a new puzzle comes tomorrow.' : you.score > S.par ? `You beat our best board of ${S.par}!` : you.score === S.par ? `You matched our best board of ${S.par}!` : `Best board we found: ${S.par}`;
    const left = mine.place.filter(x => !x).length;
    const ranOut = (you.used || 0) >= E.ROUND_MS - 1000;
    const bestRes = ev(S.best.place, true, S.best.rot);
    const topCard = Math.max(...bestRes.per.map(p => p ? p.score : 0));
    const lead = you.score && left ? `${ranOut ? 'Time ran out with' : 'You left'} ${left} empty square${left > 1 ? 's' : ''}. ` : ranOut && you.score ? 'Time ran out. ' : '';
    $('resTip').textContent = you.score && you.score < S.par ? `${lead}Tip: stack × links on one card. The best board’s top card scored ${topCard}.` : lead;
    $('shareBtn').hidden = !you.score;
    $('shareNote').hidden = !you.score;
    $('practiceBtn').classList.toggle('primary', !you.score);
    $('resRank').textContent = you.rank ? `${you.rank}/${j.count}` : '–';
    $('resTime').textContent = mmss(you.used || 0);
    $('resLinks').textContent = yours.conns.length;
    $('resCount').textContent = `${j.count} player${j.count === 1 ? '' : 's'}`;
    const named = LS.get('sf-name', '') || (you.name && you.name !== 'Player');
    $('nameForm').hidden = !!named;
    const list = $('leaderList'); list.innerHTML = '';
    let prev = 0;
    (j.board || []).forEach(r => {
      if (r.rank > prev + 1) { const g = document.createElement('li'); g.className = 'gapline'; g.textContent = '⋯'; list.append(g) }
      prev = r.rank;
      const li = document.createElement('li'); if (r.you) li.className = 'you';
      li.innerHTML = `<span class="rk">${r.rank}</span><span class="nm">${esc(r.name)}${r.you ? ' (you)' : ''}</span><span class="sc">${r.score}</span><span class="tm">${mmss(r.used)}</span>`;
      list.append(li);
    });
    if (!(j.board || []).length) list.innerHTML = '<li class="empty">No finished rounds yet.</li>';
    // Board view
    document.querySelectorAll('#boardTabs button').forEach(b => {
      b.setAttribute('aria-pressed', b.dataset.k === S.resTab);
      b.onclick = () => { S.resTab = b.dataset.k; S.deal = true; renderResults() };
    });
    const shown = S.resTab === 'best' ? S.best : mine;
    const res = ev(shown.place, true, shown.rot);
    drawBoard($('resBoard'), shown.place, res, false, shown.rot);
    $('resBoard').classList.toggle('deal', deal);
    $('resHint').textContent = `${S.resTab === 'best' ? 'Best found' : 'Your board'}: ${res.total} points, ${res.conns.length} link${res.conns.length === 1 ? '' : 's'}.${res.total ? ' Tap a card to see its sums.' : ''}`;
  }
  let nextTick = null;
  function startNextClock() {
    clearInterval(nextTick);
    const upd = () => {
      const parts = new Intl.DateTimeFormat('en-GB', { timeZone: E.TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(new Date());
      const g = t => Number(parts.find(p => p.type === t).value);
      const left = 86400 - (g('hour') % 24 * 3600 + g('minute') * 60 + g('second'));
      const h = Math.floor(left / 3600), m = Math.floor(left % 3600 / 60), s = left % 60;
      $('nextIn').textContent = `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      // A new day started while the results were open
      if (todayNum() !== S.P.day && left > 86000) { clearInterval(nextTick); boot() }
    };
    upd(); nextTick = setInterval(upd, 1000);
  }
  $('refreshBtn').onclick = async () => {
    const b = $('refreshBtn'); b.disabled = true;
    try { S.results = await api({ action: 'results', day: S.P.day }); renderResults(); toast('Leaderboard updated') }
    catch (_) { toast("Couldn't reach the server") } finally { b.disabled = false }
  };
  $('practiceBtn').onclick = startPractice;
  $('nameForm').onsubmit = async e => {
    e.preventDefault();
    const name = $('nameInput').value.trim(), err = $('nameError');
    err.hidden = true;
    if (!name) { err.textContent = 'Type a name first.'; err.hidden = false; $('nameInput').focus(); return }
    const b = $('nameBtn'); b.disabled = true;
    try {
      const j = await api({ action: 'name', day: S.P.day, name });
      LS.set('sf-name', name); S.results = j; renderResults(); toast('You’re on the board');
      const row = document.querySelector('#leaderList li.you'); if (row) row.scrollIntoView({ block: 'center' });
    } catch (_) { err.textContent = "Couldn't save your name. Try again."; err.hidden = false }
    finally { b.disabled = false }
  };
  // Hotter squares scored more, so the grid reads at a glance without giving away the placement.
  function shareText() {
    const j = S.results, you = j.you;
    const mine = yourBoard(you), res = ev(mine.place, true, mine.rot), B = S.P.board;
    const top = Math.max(1, ...res.per.map(p => p ? p.score : 0));
    const grid = [...Array(B.h).keys()].map(r => [...Array(B.w).keys()].map(c => {
      const p = res.per[B.pos.get(r + ',' + c)];
      if (!p) return '⬛';
      const f = p.score / top;
      return f >= .6 ? '🟥' : f >= .35 ? '🟧' : f >= .15 ? '🟨' : '⬜';
    }).join('')).join('\n');
    const st = starsOf(you.score, S.par);
    const rank = you.rank && j.count > 1 ? ` · #${you.rank} of ${j.count}` : '';
    return `Sixfold #${j.day} ${'⭐'.repeat(st)} ${TIER[st]}\n${you.score} points · ⏱ ${mmss(you.used)}${rank}\n${grid}\n${location.href.split('#')[0].split('?')[0]}`;
  }
  function legacyCopy(text) {
    const t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.append(t); t.select();
    let ok = false; try { ok = document.execCommand('copy') } catch (_) { }
    t.remove(); return ok;
  }
  $('shareBtn').onclick = async () => {
    const text = shareText();
    if (navigator.share && matchMedia('(pointer:coarse)').matches) {
      try { await navigator.share({ text }); return } catch (err) { if (err && err.name === 'AbortError') return }
    }
    try { await navigator.clipboard.writeText(text); toast('Copied! Paste it anywhere.'); return } catch (_) { }
    if (legacyCopy(text)) { toast('Copied! Paste it anywhere.'); return }
    openSheet({ title: 'Copy your result', body: `<pre style="margin:0;white-space:pre-wrap;user-select:text;-webkit-user-select:text">${esc(text)}</pre>` });
  };

  // ---------- start ----------
  async function startDaily() {
    const b = $('startBtn'); b.disabled = true; b.textContent = 'Starting…'; $('startError').hidden = true;
    try {
      const j = await api({ action: 'start', name: LS.get('sf-name', '') || 'Player' });
      LS.set('sf-rec-' + j.day, j.status === 'done' ? 'done' : 'playing'); LS.set('sf-tutorial', 1);
      if (j.status === 'done') showResults(j); else enterPlay(j);
    } catch (err) {
      $('startError').textContent = "Couldn't start: " + err.message; $('startError').hidden = false;
      showOnly('startScreen');
    } finally { b.disabled = false; paintStart() }
  }
  function paintStart() {
    const fresh = !LS.get('sf-tutorial', 0);
    const today = 'Play today’s puzzle · 3:00';
    $('startBtn').textContent = fresh ? 'Learn to play' : today;
    $('startBtn').onclick = fresh ? startTutorial : startDaily;
    $('altBtn').textContent = fresh ? 'Practice' : 'Practice (no clock)';
    $('altBtn').onclick = startPractice;
    $('skipBtn').hidden = !fresh;
  }
  // The daily round can't be restarted, so a newcomer who skips the tutorial gets one last check.
  $('skipBtn').onclick = () => openSheet({
    title: 'Ready?',
    body: '<p>The 3-minute clock starts right away and can’t be paused, and you only get one try today. Practice is free and has no clock.</p>',
    actions: [{ label: 'Start the clock', primary: true, fn: startDaily }, { label: 'Practice first', fn: startPractice }]
  });
  let heroTick = null;
  function startHero() {
    clearInterval(heroTick);
    const a = miniCard('blue', { 5: P_(3), 1: P_(2) }), b = miniCard('pink', { 3: P_(2), 7: P_(2) });
    const linked = pairHtml(a, b, '+5', [10, 9]);
    const apart = `<div class="pair apart"><div class="pc">${cardSvg(a)}</div><span class="gsum">+5</span><div class="pc">${cardSvg(b)}</div></div>`;
    let on = true;
    $('hero').innerHTML = linked;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    heroTick = setInterval(() => {
      if ($('startScreen').hidden) { clearInterval(heroTick); return }
      on = !on; $('hero').innerHTML = on ? linked : apart;
    }, 1800);
  }
  function showStart(day) {
    S.phase = 'start'; S.mode = 'daily';
    $('startMeta').textContent = `Puzzle #${day} · ${prettyDate(day)}`;
    startHero();
    paintStart();
    showOnly('startScreen');
  }

  async function boot() {
    $('demoBar').hidden = !DEMO;
    S.mode = 'daily';
    const today = todayNum();
    if (today < 1) { wait(`Sixfold launches on ${E.LAUNCH}.`); document.querySelector('.spinner').hidden = true; return }
    const rec = LS.get('sf-rec-' + today, null);
    if (!rec) { showStart(today); presolve(today); if (!practiceDay) nextPractice(); return }
    loadDay(today);
    wait('Loading your round…');
    try {
      const j = await api({ action: 'results', day: today });
      if (j.status === 'done') showResults(j); else enterPlay(j);
    } catch (err) {
      if (/not-started/.test(err.message)) { LS.del('sf-rec-' + today); showStart(today) }
      else wait("Couldn't reach the server. Check your connection and try again.", boot);
    }
  }
  $('demoReset').onclick = () => {
    const today = todayNum();
    LS.set('sf-demo-rows', LS.get('sf-demo-rows', []).filter(r => !(r.day === today && r.device === device)));
    LS.del('sf-rec-' + today); LS.del('sf-place-' + today); LS.del('sf-top-' + today);
    clearInterval(tick); clearInterval(nextTick); S.P = null; boot();
  };
  boot();
})();
