/**
 * TLC HUB: sends each new Meta lead in this Google Sheet to HUB.
 *
 * Paste into the lead sheet: Extensions → Apps Script. Save, reload the sheet,
 * then use the "TLC HUB" menu → Set up. The key is asked for there; never type it here.
 *
 * It only adds one column, "HUB", which says what happened to each row:
 *   Sent …            HUB has it
 *   Already in HUB    was there before this script was set up; never sent
 *   Waiting …         not in HUB yet; tried again every 5 minutes
 *   Refused …         HUB can't use this row
 * Don't delete that column. To send a row again, clear its HUB cell.
 *
 * Tested in lib/leads/__tests__/metaSheet.test.ts: change both together.
 */

var HUB_URL = 'https://hub.theloanconnection.com.sg/api/leads/incoming';
/** The same name the old leads were uploaded under, so they stay one source. */
var SOURCE = 'Facebook_Lead';

var MARK = 'HUB';
/** The team's own working column, not something the client told us. */
var NOT_SENT = ['status', 'leadstatus'];
/** More unmarked rows than this means the HUB column was cleared, not that many new leads. */
var MAX_NEW = 100;
var MAX_RUN_MS = 4 * 60 * 1000;

function onOpen() {
  SpreadsheetApp.getUi().createMenu('TLC HUB')
    .addItem('Set up', 'setUp')
    .addItem('Send new leads now', 'sendNow')
    .addItem('Stop sending', 'stopSending')
    .addToUi();
}

// ── Menu ─────────────────────────────────────────────────────

function setUp() {
  var ui = SpreadsheetApp.getUi();
  var props = PropertiesService.getDocumentProperties();
  var sheet = SpreadsheetApp.getActiveSheet();
  var t = readTable(sheet);
  if (!t.phone && !t.email) return ui.alert('Row 1 of the tab "' + sheet.getName() + '" has no Phone or Email heading. Open the tab with the leads, then choose Set up again.');

  var saved = props.getProperty('KEY');
  var ask = ui.prompt('Step 1 of 2: the key', 'In HUB: Admin → Settings → Lead Inbox → Key → Copy. Paste it here.' + (saved ? '\n\nLeave empty to keep the key you have.' : ''), ui.ButtonSet.OK_CANCEL);
  if (ask.getSelectedButton() !== ui.Button.OK) return;
  var key = ask.getResponseText().trim() || saved || '';
  var check = testKey(key);
  if (check) return ui.alert(check);

  var last = 1;
  t.rows.forEach(function (r) { if (r.filled) last = r.number; });
  var from = ui.prompt('Step 2 of 2: where to start',
    'The last lead in "' + sheet.getName() + '" is in row ' + last + '.\n\nWhich is the FIRST row HUB does not have yet?\nLeave empty if HUB has them all. Only leads that arrive from now on are sent then.', ui.ButtonSet.OK_CANCEL);
  if (from.getSelectedButton() !== ui.Button.OK) return;
  var answer = from.getResponseText().trim();
  if (answer && !(/^\d+$/.test(answer) && Number(answer) >= 2)) return ui.alert('Type a row number, like ' + (last + 1) + '. Nothing was changed.');
  var first = answer ? Number(answer) : last + 1;
  var fresh = t.rows.filter(function (r) { return r.filled && r.number >= first && !isDone(r.mark); }).length;
  if (fresh > 20 && ui.alert('Send ' + fresh + ' leads?', 'A lead HUB already has goes back to New, because it looks like the client asked again. Continue only if HUB does not have these.', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;

  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(30000)) return ui.alert('Leads are being sent right now. Try again in a minute.');
  try {
    t = readTable(sheet);
    var col = t.mark || addMarkColumn(sheet);
    t.rows.forEach(function (r) {
      if (!r.filled || isDone(r.mark)) return;
      if (r.number < first) sheet.getRange(r.number, col).setValue('Already in HUB');
      else if (r.number <= last) sheet.getRange(r.number, col).setValue('Waiting to send');
    });
    props.setProperties({ KEY: key, SHEET_ID: String(sheet.getSheetId()) });
    removeTimer();
    ScriptApp.newTrigger('sendNewLeads').timeBased().everyMinutes(5).create();
  } finally { lock.releaseLock(); }
  ui.alert('Done. New leads go to HUB every 5 minutes.' + (fresh ? '\n\n' + fresh + ' waiting now.' : '') + '\n\nThe "HUB" column shows what happened to each row. Please don\'t delete it.');
}

function sendNow() {
  var r = send();
  SpreadsheetApp.getUi().alert(r.busy ? 'Leads are already being sent. Look at the HUB column in a minute.'
    : (r.sent ? r.sent + ' sent to HUB.' : 'No new leads sent.') + (r.refused ? '\n' + r.refused + ' refused: see the HUB column.' : '') + (r.problem ? '\n\n' + r.problem : ''));
}

function stopSending() {
  removeTimer();
  SpreadsheetApp.getUi().alert('Stopped. New leads stay in this sheet until you choose Set up again.');
}

/** Every 5 minutes. A problem is thrown on purpose: Google then emails the person who set this up. */
function sendNewLeads() {
  var r = send();
  if (r.problem) throw new Error(r.problem);
}

// ── Sending ──────────────────────────────────────────────────

function send() {
  var out = { sent: 0, refused: 0, problem: '', busy: false };
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(1000)) { out.busy = true; return out; }
  try {
    var props = PropertiesService.getDocumentProperties();
    var key = props.getProperty('KEY'), sheetId = props.getProperty('SHEET_ID');
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets().filter(function (s) { return String(s.getSheetId()) === sheetId; })[0];
    if (!key || !sheet) { out.problem = 'Not set up, or the tab with the leads was deleted. Choose TLC HUB → Set up.'; return out; }
    var t = readTable(sheet);
    if (!t.mark) { out.problem = 'The "HUB" column is missing, so I can\'t tell which leads were sent. Nothing was sent. Choose TLC HUB → Set up.'; return out; }
    var todo = t.rows.filter(function (r) { return r.filled && !isDone(r.mark); });
    if (todo.filter(function (r) { return !r.mark; }).length > MAX_NEW) {
      out.problem = 'More than ' + MAX_NEW + ' rows have an empty HUB cell. Nothing was sent, in case the column was cleared by mistake. Choose TLC HUB → Set up.';
      return out;
    }

    var start = Date.now();
    for (var i = 0; i < todo.length && Date.now() - start < MAX_RUN_MS; i++) {
      var row = todo[i];
      if (!row.reachable) { mark(sheet, t, row, 'Waiting: no phone or email in this row'); continue; }
      var res = post(key, row.lead);
      if (res.saved) { out.sent++; if (!mark(sheet, t, row, 'Sent ' + now())) break; continue; }
      if (res.code === 400 || res.code === 413) { out.refused++; if (!mark(sheet, t, row, 'Refused: HUB can\'t read this row')) break; continue; }
      // Anything else would happen to the next row too: stop, and try them all again next time.
      mark(sheet, t, row, 'Waiting: HUB did not answer, trying again');
      out.problem = res.code === 401 ? 'HUB does not accept the key any more. Choose TLC HUB → Set up and paste the new key.'
        : 'HUB could not take the leads just now (' + (res.code || 'no answer') + '). They are kept here and sent again automatically.';
      break;
    }
  } finally { lock.releaseLock(); }
  return out;
}

/** Saved only when HUB itself says so. A redirect or an error page is not a yes. */
function post(key, lead) {
  try {
    var r = UrlFetchApp.fetch(HUB_URL, {
      method: 'post', contentType: 'application/json', headers: { 'X-Hub-Key': key },
      payload: JSON.stringify(lead), muteHttpExceptions: true, followRedirects: false
    });
    var code = r.getResponseCode(), ok = false;
    try { ok = JSON.parse(r.getContentText()).ok === true; } catch (e) { ok = false; }
    return { code: code, saved: (code === 200 || code === 201) && ok };
  } catch (e) { return { code: 0, saved: false }; }
}

/** An empty lead: HUB checks the key first, then says there is nothing in it (400). Nothing is saved. */
function testKey(key) {
  if (!/^hub_[0-9a-f]{64}$/.test(key)) return 'That is not a HUB key. It starts with "hub_". Copy it again from HUB, then choose Set up again.';
  var code = post(key, {}).code;
  if (code === 400) return '';
  return code === 401 ? 'HUB does not know this key. Copy it again from HUB, then choose Set up again.' : 'HUB did not answer (' + (code || 'no connection') + '). Try again in a few minutes.';
}

/**
 * Only if the row is still the lead that was sent: somebody may have sorted the sheet
 * meanwhile. An unmarked lead is safe, because sending it again saves nothing twice.
 */
function mark(sheet, t, row, text) {
  if (row.mark === text) return true;
  var again = readRow(sheet, t, row.number);
  if (again.lead['Submission ID'] !== row.lead['Submission ID']) return false;
  sheet.getRange(row.number, t.mark).setValue(text);
  SpreadsheetApp.flush();
  return true;
}

// ── Reading the sheet ────────────────────────────────────────

function readTable(sheet) {
  var width = Math.max(1, sheet.getLastColumn()), height = Math.max(1, sheet.getLastRow());
  var range = sheet.getRange(1, 1, height, width), shown = range.getDisplayValues(), raw = range.getValues();
  var t = { heads: shown[0].map(function (h) { return h.trim(); }), mark: 0, phone: false, email: false, rows: [], sheetId: String(sheet.getSheetId()) };
  t.heads.forEach(function (h, i) {
    if (h === MARK) t.mark = i + 1;
    if (isPhone(h)) t.phone = true;
    if (/e-?mail/i.test(h)) t.email = true;
  });
  for (var r = 1; r < height; r++) t.rows.push(toRow(t, r + 1, shown[r], raw[r]));
  return t;
}

function readRow(sheet, t, number) {
  var range = sheet.getRange(number, 1, 1, t.heads.length);
  return toRow(t, number, range.getDisplayValues()[0], range.getValues()[0]);
}

/** One row → what HUB receives: every filled cell with its own heading. */
function toRow(t, number, shown, raw) {
  var answers = [], date = '', time = '', reachable = false, markText = '';
  t.heads.forEach(function (head, i) {
    var plain = head.toLowerCase().replace(/[^a-z0-9]/g, '');
    // A long number can be shown as 6.59E+09.
    var value = typeof raw[i] === 'number' && /E\+/i.test(shown[i]) ? String(raw[i]) : String(shown[i]).trim();
    if (head === MARK) { markText = value; return; }
    if (!value || NOT_SENT.indexOf(plain) >= 0) return;
    if (!date && (plain === 'enquirydate' || plain === 'date')) { date = isDate(raw[i]) ? stamp(raw[i]) : value; return; }
    if (!time && (plain === 'enquirytime' || plain === 'time')) { time = value; return; }
    if ((isPhone(head) && value.replace(/\D/g, '').length >= 7) || (/e-?mail/i.test(head) && value.indexOf('@') > 0)) reachable = true;
    answers.push({ label: head || 'Column ' + (i + 1), value: value });
  });
  var lead = { source: SOURCE };
  // The cell's own time only counts when there is no time column.
  if (date) lead['Submitted at'] = time ? date.replace(/ 00:00:00$/, '') + ' ' + time : date.replace(/ 00:00:00$/, '');
  else if (time) answers.push({ label: 'Enquiry time', value: time });
  lead.answers = answers;
  // The same row always gets the same id, so HUB knows a second try when it sees one.
  lead['Submission ID'] = 'sheet-' + fingerprint(JSON.stringify([t.sheetId, lead]));
  return { number: number, mark: markText, filled: answers.length > 0, reachable: reachable, lead: lead };
}

function isPhone(head) { return /phone|mobile|whatsapp|contact (no|number)/i.test(head.replace(/_/g, ' ')); }
function isDate(v) { return Object.prototype.toString.call(v) === '[object Date]'; }
function isDone(text) { return !!text && text.indexOf('Waiting') !== 0; }
function zone() { return SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(); }
function stamp(d) { return Utilities.formatDate(d, zone(), 'yyyy-MM-dd HH:mm:ss'); }
function now() { return Utilities.formatDate(new Date(), zone(), 'd MMM yyyy, h:mm a'); }

function fingerprint(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('').slice(0, 32);
}

function addMarkColumn(sheet) {
  var last = sheet.getLastColumn();
  if (last >= sheet.getMaxColumns()) sheet.insertColumnAfter(last);
  sheet.getRange(1, last + 1).setValue(MARK).setFontWeight('bold');
  return last + 1;
}

function removeTimer() {
  ScriptApp.getProjectTriggers().forEach(function (x) { if (x.getHandlerFunction() === 'sendNewLeads') ScriptApp.deleteTrigger(x); });
}
