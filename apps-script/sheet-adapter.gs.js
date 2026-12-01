/* ---- Google Sheets storage and web app entry points ---- */
const SHEET_NAME = 'Plays';
const COLS = ['day', 'device', 'name', 'start', 'deadline', 'place', 'saved', 'score', 'finished', 'used', 'started (local time)'];

function playsSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(COLS);
    sh.setFrozenRows(1);
  }
  return sh;
}

function SheetStore_() {
  const sh = playsSheet_();
  const values = sh.getDataRange().getValues();
  const rows = [];
  for (let i = 1; i < values.length; i++) {
    const v = values[i];
    if (v[0] === '' || v[1] === '') continue;
    rows.push({
      _r: i + 1,
      day: Number(v[0]), device: String(v[1]), name: String(v[2]),
      start: Number(v[3]), deadline: Number(v[4]),
      place: v[5] ? JSON.parse(v[5]) : null,
      saved: Number(v[6]) || 0,
      score: v[7] === '' ? null : Number(v[7]),
      finished: Number(v[8]) || 0, used: Number(v[9]) || 0
    });
  }
  const toValues = r => [r.day, r.device, r.name, r.start, r.deadline, r.place ? JSON.stringify(r.place) : '', r.saved || '', r.score == null ? '' : r.score, r.finished || '', r.score == null ? '' : r.used,
    Utilities.formatDate(new Date(r.start), Sixfold.TZ, 'yyyy-MM-dd HH:mm:ss')];
  return {
    find: (day, device) => rows.find(r => r.day === day && r.device === device) || null,
    listDay: day => rows.filter(r => r.day === day),
    insert: r => {
      sh.appendRow(toValues(r));
      r._r = sh.getLastRow(); rows.push(r);
    },
    update: r => { sh.getRange(r._r, 1, 1, COLS.length).setValues([toValues(r)]) }
  };
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function todayStr_() {
  return Utilities.formatDate(new Date(), Sixfold.TZ, 'yyyy-MM-dd');
}

// The game posts JSON as plain text, so browsers send it without a CORS preflight.
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    return json_(SixfoldServer.handle(req, SheetStore_(), Date.now(), todayStr_()));
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    try { lock.releaseLock() } catch (_) { }
  }
}

// Opening the web app URL in a browser shows this, which is a quick way to check the deploy.
function doGet() {
  const day = Sixfold.dayFromDateStr(todayStr_());
  return json_({ ok: true, app: 'Sixfold', puzzle: day, date: todayStr_() });
}

// Run once from the editor (Run ▸ setup) to create the Plays tab and grant permissions.
function setup() {
  playsSheet_();
  Logger.log('Ready. Today is puzzle #' + Sixfold.dayFromDateStr(todayStr_()));
}
