/* Sixfold game server logic. Runs inside Google Apps Script (over a Google Sheet)
   and, in demo mode, inside the browser (over localStorage). The storage is passed in:
   store.find(day, device), store.insert(row), store.update(row), store.listDay(day).

   Actions (all POST, JSON):
     start   {device, name}            start today's round, or return the existing one
     save    {device, day, placement}  keep the latest board while the clock runs
     submit  {device, day, placement}  lock in (or time ran out); scores the board
     name    {device, day, name}       set the player's leaderboard name
     results {device, day}             round status, plus the leaderboard once finished */
(function (G) {
  const E = G.Sixfold;

  const cleanName = n => String(n == null ? '' : n).replace(/[\u0000-\u001f<>"]/g, '').replace(/\s+/g, ' ').trim().replace(/^[=+\-@']+/, '').trim().slice(0, 20) || 'Player';
  const cleanDevice = d => (typeof d === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(d)) ? d : null;
  const expired = (row, now) => now > row.deadline + E.GRACE_MS;

  function finalize(store, row, now) {
    row.score = row.place ? E.scorePlacement(row.day, row.place) : 0;
    row.finished = Math.min(now, row.deadline);
    row.used = Math.max(0, row.finished - row.start);
    store.update(row);
  }

  function leaderboard(store, day, device, now) {
    const rows = store.listDay(day);
    // Players who left mid-round are scored from their last saved board once their clock runs out
    rows.forEach(r => { if (r.score == null && expired(r, now)) finalize(store, r, now) });
    const done = rows.filter(r => r.score != null)
      .sort((a, b) => b.score - a.score || a.used - b.used || a.start - b.start);
    const list = done.map((r, i) => ({ rank: i + 1, name: r.name, score: r.score, used: r.used, you: r.device === device }));
    const me = list.find(r => r.you) || null;
    const top = list.slice(0, 100);
    if (me && me.rank > 100) top.push(me);
    return { count: list.length, top: list[0] || null, board: top, you: me };
  }

  function status(store, row, now) {
    if (row.score == null) {
      return { ok: true, status: 'playing', day: row.day, name: row.name, start: row.start, deadline: row.deadline, now, place: row.place };
    }
    const lb = leaderboard(store, row.day, row.device, now);
    return {
      ok: true, status: 'done', day: row.day, now,
      you: Object.assign({}, lb.you, { name: row.name, score: row.score, used: row.used, place: row.place }),
      count: lb.count, top: lb.top, board: lb.board
    };
  }

  function handle(req, store, now, todayStr) {
    req = req || {};
    const device = cleanDevice(req.device);
    if (!device) return { ok: false, error: 'Missing or invalid device id.' };
    const today = E.dayFromDateStr(todayStr);
    if (today < 1) return { ok: false, error: 'Sixfold has not launched yet.' };

    if (req.action === 'start') {
      let row = store.find(today, device);
      if (!row) {
        row = { day: today, device, name: cleanName(req.name), start: now, deadline: now + E.ROUND_MS, place: null, saved: 0, score: null, finished: 0, used: 0 };
        store.insert(row);
      }
      if (row.score == null && expired(row, now)) finalize(store, row, now);
      return status(store, row, now);
    }

    // Everything else refers to a round already started. Allow yesterday's round
    // so a game that crosses midnight can still finish.
    const day = Number(req.day);
    if (!(day === today || day === today - 1)) return { ok: false, error: 'That puzzle is closed.' };
    const row = store.find(day, device);
    if (!row) return { ok: false, error: 'not-started' };

    if (req.action === 'save' || req.action === 'submit') {
      if (row.score == null && !expired(row, now)) {
        const place = E.cleanPlacement(req.placement);
        if (place) { row.place = place; row.saved = now; store.update(row) }
      }
      if (req.action === 'save') return { ok: true };
      if (row.score == null) finalize(store, row, now);
      return status(store, row, now);
    }
    if (req.action === 'name') {
      row.name = cleanName(req.name); store.update(row);
      return status(store, row, now);
    }
    if (req.action === 'results') {
      if (row.score == null && expired(row, now)) finalize(store, row, now);
      return status(store, row, now);
    }
    return { ok: false, error: 'Unknown action.' };
  }

  G.SixfoldServer = { handle };
})(typeof globalThis !== 'undefined' ? globalThis : this);
