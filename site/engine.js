/* Sixfold engine. Shared by the web page and the Google Apps Script backend.
   Rules: a card is worth the sum of its + numbers. When two numbers touch, both cards get both:
   + numbers add, × numbers multiply. A card on a square of its own color has its score doubled,
   or, on a +20 square, gets +20 after everything else.
   The board is 3 wide by 2 tall, the hand is 8 cards, and any card can be turned a quarter at a time. */
(function (G) {
  // ---- Daily settings. Change LAUNCH to the day puzzle #1 should be. ----
  const LAUNCH = '2026-12-01';        // puzzle #1 (YYYY-MM-DD, in TZ below)
  const TZ = 'America/New_York';      // the daily puzzle rolls over at midnight here
  const ROUND_MS = 3 * 60 * 1000;     // 3:00 per player
  const GRACE_MS = 5000;              // network grace after the clock hits 0:00
  const BIG_NUMBERS_FROM = 21;        // puzzle #21 (Dec 21 2026) on, and all practice boards, deal the bigger ×s and uneven + pairs

  const TYPES = ['blue', 'pink', 'gold', 'purple'];
  const TYPE_WORD = { blue: 'Blue', pink: 'Pink', gold: 'Gold', purple: 'Purple' };
  const COLOR_MULT = 2;
  const COLOR_PLUS = 20;              // a +20 square adds this after all multiplying
  const SIDES = [1, 3, 5, 7];
  const BOARD_ROWS = ['XXX', 'XXX'];  // 3 wide, 2 tall
  const CELLS = 6, HAND = 8;

  // Quarter turns clockwise. Spot k sits at row k/3, column k%3; one turn moves (r, c) to (c, 2 - r).
  function turnSlots(slots, q) {
    q = ((q | 0) % 4 + 4) % 4;
    let s = slots;
    for (let t = 0; t < q; t++) {
      const o = Array(9).fill(null);
      for (let k = 0; k < 9; k++) { const r = Math.floor(k / 3), c = k % 3; o[c * 3 + (2 - r)] = s[k] }
      s = o;
    }
    return s;
  }
  // The card as it looks after q quarter turns.
  const turned = (ch, q) => (q ? Object.assign({}, ch, { slots: turnSlots(ch.slots, q) }) : ch);

  function mulberry(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } }
  const ri = (r, a, b) => a + Math.floor(r() * (b - a + 1));
  const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
  function shuffle(r, a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1));[a[i], a[j]] = [a[j], a[i]] } return a }

  function makeChar(r, arch, id) {
    const slots = Array(9).fill(null);
    const P = v => ({ op: '+', v }), X = v => ({ op: 'x', v });
    const sides = shuffle(r, SIDES.slice());
    // No +1s: they barely count next to a ×, so every + number is at least 2.
    if (arch === 'big') sides.slice(0, 2).forEach(s => slots[s] = P(ri(r, 4, 7)));
    if (arch === 'many') sides.slice(0, 3).forEach(s => slots[s] = P(ri(r, 2, 4)));
    if (arch === 'mult') { slots[sides[0]] = X(r() < .3 ? 3 : 2); slots[sides[1]] = P(ri(r, 2, 5)); }
    if (arch === 'mixed') { slots[sides[0]] = X(2); slots[sides[1]] = P(ri(r, 2, 4)); slots[sides[2]] = P(ri(r, 2, 4)); }
    slots[4] = { op: 'total' };
    return { id, arch, type: pick(r, TYPES), slots };
  }
  function ownTotal(ch) {
    let sum = 0;
    for (const s of SIDES) { const sl = ch.slots[s]; if (sl && sl.op === '+') sum += sl.v }
    return sum;
  }
  function deal(seed, day) {
    const r = mulberry(seed);
    const comp = shuffle(r, ['big', 'big', 'many', 'many', 'many', 'mult', 'mult', 'mixed']);
    if (!(day >= BIG_NUMBERS_FROM)) return comp.map((a, i) => makeChar(r, a, 'c' + i));
    return dealBig(r, comp);
  }
  // From BIG_NUMBERS_FROM: the three × cards are a ×2, a ×3 or ×4, and a ×4 or ×5, so every hand has a big one.
  // Each adder card has a profile, and cards of one kind in a hand never share it:
  //   even:   a set total, numbers close together (two numbers: 9–11, within 2, like 5+5; three: 7–10, within 2, like 4+3+3)
  //   uneven: a set total, one big number (two numbers: 9–11 with a 1 or 2, like 9+1; three: 7–10, like 7+1+1)
  //   random: no set total, each number 2–7 (like 7+2 or 6+4+7)
  // The two two-number cards take 2 of the 3 profiles; the three three-number cards take one each.
  // No card may be one another card beats outright (see beats).
  function dealBig(r, comp) {
    const xs = shuffle(r, [2, ri(r, 3, 4), ri(r, 4, 5)]);
    const P = v => ({ op: '+', v }), X = v => ({ op: 'x', v });
    const bigP = shuffle(r, ['even', 'uneven', 'random']).slice(0, 2), manyP = shuffle(r, ['even', 'uneven', 'random']);
    const cards = comp.map((arch, i) => ({
      id: 'c' + i, arch, type: pick(r, TYPES),
      xv: arch === 'mult' || arch === 'mixed' ? xs.pop() : 0,
      profile: arch === 'big' ? bigP.pop() : arch === 'many' ? manyP.pop() : null
    }));
    const fits = (profile, vs) => {
      const lo = Math.min(...vs), hi = Math.max(...vs), sum = vs.reduce((a, b) => a + b, 0);
      if (profile === 'even') return hi - lo <= 2;
      return vs.length === 2 ? lo <= 2 : sum - hi <= 3; // uneven
    };
    const adders = (profile, parts) => {
      if (profile === 'random') return Array.from({ length: parts }, () => ri(r, 2, 7));
      for (;;) {
        const total = parts === 2 ? ri(r, 9, 11) : ri(r, 7, 10), vs = []; let left = total;
        for (let k = 1; k < parts; k++) { const v = ri(r, 1, 9); vs.push(v); left -= v }
        vs.push(left);
        if (left >= 1 && left <= 9 && fits(profile, vs)) return vs;
      }
    };
    const numbers = c => {
      const slots = Array(9).fill(null), sides = shuffle(r, SIDES.slice());
      if (c.arch === 'big') adders(c.profile, 2).forEach((v, k) => slots[sides[k]] = P(v));
      if (c.arch === 'many') adders(c.profile, 3).forEach((v, k) => slots[sides[k]] = P(v));
      if (c.arch === 'mult') { slots[sides[0]] = X(c.xv); slots[sides[1]] = P(ri(r, 2, 6)) }
      if (c.arch === 'mixed') { slots[sides[0]] = X(c.xv); slots[sides[1]] = P(ri(r, 1, 4)); slots[sides[2]] = P(ri(r, 1, 4)) }
      slots[4] = { op: 'total' };
      return slots;
    };
    const hand = cards.map(c => ({ id: c.id, arch: c.arch, type: c.type, slots: numbers(c) }));
    // While one card beats another outright, deal both of them again (each keeps its profile and ×).
    for (let tries = 0; tries < 500; tries++) {
      let a = -1, b = -1;
      for (let i = 0; i < hand.length && a < 0; i++) for (let j = 0; j < hand.length; j++) if (i !== j && beats(hand[j].slots, hand[i].slots)) { a = i; b = j; break }
      if (a < 0) break;
      hand[a].slots = numbers(cards[a]); hand[b].slots = numbers(cards[b]);
    }
    return hand;
  }
  // True if some turn of card b is at least as good as card a on every side: same kind of number, and as big or bigger.
  function beats(b, a) {
    for (let q = 0; q < 4; q++) {
      const t = turnSlots(b, q);
      if (SIDES.every(s => !a[s] || (t[s] && t[s].op === a[s].op && t[s].v >= a[s].v))) return true;
    }
    return false;
  }
  // chars: the day's hand. A colored square only ever uses a color some card in the hand has.
  function makeBoard(seed, chars) {
    const rows = BOARD_ROWS, shapeKey = 'wide';
    const r = mulberry(seed * 31 + shapeKey.charCodeAt(0) * 977 + shapeKey.length);
    const cells = [];
    rows.forEach((row, y) => [...row].forEach((ch, x) => { if (ch === 'X') cells.push({ r: y, c: x, type: null }) }));
    const pos = new Map(cells.map((c, i) => [c.r + ',' + c.c, i]));
    const order = shuffle(r, cells.map((_, i) => i));
    const have = chars ? TYPES.filter(t => chars.some(ch => ch.type === t)) : TYPES;
    // Same first draw as before, so boards that were already fine don't change; redraw only a color nobody holds.
    const colored = order.slice(0, Math.floor(cells.length / 3));
    colored.forEach(i => { let t = pick(r, TYPES); if (!have.includes(t)) t = pick(r, have); cells[i].type = t });
    // Every colored square is ×2, except that on about half the days one of them is +20 instead.
    // Own random stream, so adding this left the colors above unchanged.
    cells.forEach(c => c.bonus = 'x');
    const rb = mulberry(seed * 131 + 17);
    if (colored.length > 1 && rb() < .5) cells[pick(rb, colored)].bonus = '+';
    // About 1 day in 3 gets a third colored square, half the time ×2 and half +20. Own random stream again,
    // so the first two squares keep their color and bonus.
    const rt = mulberry(seed * 733 + 5), extra = order[colored.length];
    if (extra !== undefined && rt() < 1 / 3) { cells[extra].type = pick(rt, have); cells[extra].bonus = rt() < .5 ? '+' : 'x' }
    const pairs = [];
    cells.forEach((c, i) => {
      for (const [dr, dc] of [[0, 1], [1, 0]]) {
        const j = pos.get((c.r + dr) + ',' + (c.c + dc));
        if (j !== undefined) pairs.push({ a: i, b: j, sa: (dr + 1) * 3 + (dc + 1), sb: (1 - dr) * 3 + (1 - dc), gr: 2 * c.r + dr, gc: 2 * c.c + dc });
      }
    });
    return { w: rows[0].length, h: rows.length, cells, pos, pairs };
  }
  const colorMatch = (cell, ch) => !!(cell.type && ch && cell.type === ch.type);
  const isPlusSquare = cell => !!(cell.type && cell.bonus === '+');
  const bonusText = cell => isPlusSquare(cell) ? '+' + COLOR_PLUS : '×' + COLOR_MULT;

  // place: a card id (or null) per square. rot: quarter turns per card id (missing = 0).
  function evaluate(board, byId, place, detail, rot) {
    const cells = board.cells, n = cells.length;
    const eff = new Array(n);
    for (let i = 0; i < n; i++) { if (place[i]) eff[i] = turnSlots(byId.get(place[i]).slots, rot ? rot[place[i]] : 0) }
    const pts = new Array(n).fill(0), mult = new Array(n).fill(1), plusIn = new Array(n).fill(0);
    const hits = detail ? cells.map(() => new Set()) : null, inc = detail ? cells.map(() => []) : null;
    for (let i = 0; i < n; i++) { if (!eff[i]) continue; pts[i] = ownTotal(byId.get(place[i])) }
    const base = pts.slice();
    const conSlot = new Set(), gaps = [];
    const give = (me, from, p, m, dr, dc) => {
      if (p) { pts[me] += p; plusIn[me] += p }
      if (m != null) mult[me] *= m;
      if (detail) {
        const dir = (dr + 1) * 3 + (dc + 1);
        if (p) inc[me].push({ from, op: '+', v: p, junction: true, dir });
        if (m != null) inc[me].push({ from, op: 'x', v: m, junction: true, dir });
      }
    };
    for (const pr of board.pairs) {
      const { a, b } = pr; if (!eff[a] || !eff[b]) continue;
      const sa = eff[a][pr.sa], sb = eff[b][pr.sb];
      if (!sa || !sb) continue; // only touching numbers pay out
      let p = 0, m = null;
      for (const sl of [sa, sb]) { if (sl.op === '+') p += sl.v; else m = (m || 1) * sl.v }
      const A = cells[a], B = cells[b];
      if (detail) { hits[a].add(pr.sa); hits[b].add(pr.sb) }
      conSlot.add(a * 9 + pr.sa); conSlot.add(b * 9 + pr.sb);
      give(a, b, p, m, B.r - A.r, B.c - A.c); give(b, a, p, m, A.r - B.r, A.c - B.c);
      gaps.push({ gr: pr.gr, gc: pr.gc, a, b, sa, sb, plus: p, mult: m });
    }
    let total = 0; const per = [];
    for (let i = 0; i < n; i++) {
      if (!eff[i]) { per.push(null); continue }
      const hit = colorMatch(cells[i], byId.get(place[i])), plusSq = isPlusSquare(cells[i]);
      const cm = hit && !plusSq ? COLOR_MULT : 1, flat = hit && plusSq ? COLOR_PLUS : 0;
      const sc = pts[i] * mult[i] * cm + flat; total += sc;
      per.push({ base: base[i], plusIn: plusIn[i], pts: pts[i], mult: mult[i], cm, flat, score: sc });
    }
    return detail ? { total, per, hits, inc, conSlot, conns: gaps, gaps } : total;
  }

  // Local search over placements: swap two squares, swap a square with a spare card, or turn a card.
  // A card that moves also tries every turn, so a good card isn't rejected for facing the wrong way.
  function solve(board, chars, seed, restarts) {
    const byId = new Map(chars.map(c => [c.id, c]));
    const n = board.cells.length, ids = chars.map(c => c.id);
    const r = mulberry(seed ^ 0x5bd1e995);
    let best = -Infinity, bestP = null, bestR = null;
    for (let rs = 0; rs < restarts; rs++) {
      const all = shuffle(r, ids.slice()); const arr = all.slice(0, n), bench = all.slice(n);
      const rot = {}; ids.forEach(id => rot[id] = Math.floor(r() * 4));
      const ev = () => evaluate(board, byId, arr, false, rot);
      let cur = ev(), improved = true;
      // Tries every turn of the given cards where they stand; keeps the best if it beats cur.
      const tryTurns = (a, b) => {
        const ra = rot[a], rb = b ? rot[b] : 0; let top = -Infinity, ta = ra, tb = rb;
        for (let qa = 0; qa < 4; qa++) for (let qb = 0; qb < (b ? 4 : 1); qb++) {
          rot[a] = qa; if (b) rot[b] = qb;
          const v = ev(); if (v > top) { top = v; ta = qa; tb = qb }
        }
        rot[a] = ra; if (b) rot[b] = rb;
        if (top > cur) { rot[a] = ta; if (b) rot[b] = tb; cur = top; return true }
        return false;
      };
      while (improved) {
        improved = false;
        for (let i = 0; i < n; i++) {
          if (tryTurns(arr[i])) improved = true;
          for (let j = i + 1; j < n; j++) { [arr[i], arr[j]] = [arr[j], arr[i]]; if (tryTurns(arr[i], arr[j])) improved = true; else[arr[i], arr[j]] = [arr[j], arr[i]] }
          for (let b = 0; b < bench.length; b++) { [arr[i], bench[b]] = [bench[b], arr[i]]; if (tryTurns(arr[i])) improved = true; else[arr[i], bench[b]] = [bench[b], arr[i]] }
        }
      }
      if (cur > best) { best = cur; bestP = arr.slice(); bestR = {}; arr.forEach(id => bestR[id] = rot[id]) }
    }
    return { score: best, place: bestP, rot: bestR };
  }

  // ---- Daily puzzle ----
  function dayFromDateStr(s) {
    const [y, m, d] = s.split('-').map(Number), [a, b, c] = LAUNCH.split('-').map(Number);
    return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(a, b - 1, c)) / 864e5) + 1;
  }
  function dateStrFromDay(day) {
    const [a, b, c] = LAUNCH.split('-').map(Number);
    return new Date(Date.UTC(a, b - 1, c) + (day - 1) * 864e5).toISOString().slice(0, 10);
  }
  const seedForDay = day => 1000 + ((day * 7919) % 9000);
  function puzzle(day) {
    const seed = seedForDay(day), chars = deal(seed, day), board = makeBoard(seed, chars);
    return { day, seed, chars, board, byId: new Map(chars.map(c => [c.id, c])) };
  }
  // A placement travels as 6 entries, each null or "cN:q" (card c0..c7, turned q quarter turns).
  const encode = (place, rot) => place.map(id => id ? id + ':' + ((rot && rot[id]) | 0) : null);
  function decode(enc) {
    const place = [], rot = {};
    (enc || []).forEach(v => { if (!v) { place.push(null); return } const [id, q] = String(v).split(':'); place.push(id); rot[id] = Number(q) || 0 });
    return { place, rot };
  }
  // Checks a submitted placement and returns it in the "cN:q" form, or null if it's malformed.
  function cleanPlacement(p) {
    if (!Array.isArray(p) || p.length !== CELLS) return null;
    const seen = new Set(), out = [];
    for (const v of p) {
      if (v == null || v === '') { out.push(null); continue }
      const m = typeof v === 'string' && /^(c[0-7])(?::([0-3]))?$/.exec(v);
      if (!m || seen.has(m[1])) return null;
      seen.add(m[1]); out.push(m[1] + ':' + (Number(m[2]) || 0));
    }
    return out;
  }
  const scorePlacement = (day, enc) => { const P = puzzle(day), d = decode(enc); return evaluate(P.board, P.byId, d.place, false, d.rot) };

  G.Sixfold = {
    LAUNCH, TZ, ROUND_MS, GRACE_MS, BIG_NUMBERS_FROM, TYPES, COLOR_MULT, COLOR_PLUS, SIDES, CELLS, HAND,
    mulberry, deal, makeBoard, ownTotal, evaluate, solve, colorMatch, isPlusSquare, bonusText, turnSlots, turned,
    dayFromDateStr, dateStrFromDay, seedForDay, puzzle, encode, decode, cleanPlacement, scorePlacement
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
