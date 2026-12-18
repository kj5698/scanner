/**
 * Home Inventory — Google Apps Script for the "joseses" sheet.
 *
 * Install: open the joseses sheet → Extensions → Apps Script → paste this
 * whole file over Code.gs → Save → Deploy → New deployment → type "Web app"
 * → Execute as: Me → Who has access: Anyone → Deploy. Copy the /exec link
 * into the app's Settings → Sheet link. The PIN is in the Settings tab (B2).
 *
 * Tabs used: Items, Rooms, Log, Settings (created if missing).
 */

var ITEM_COLS = ['ID', 'UPC', 'Name', 'Room', 'Spot', 'Category', 'Qty', 'Min', 'Unit', 'Value', 'Notes', 'Updated', 'Added', 'By'];
var LOG_COLS = ['Time', 'Action', 'ItemID', 'UPC', 'Name', 'Room', 'Change', 'QtyAfter', 'By', 'OpID'];

function doGet(e) { return out_(handle_((e && e.parameter) || {})); }

function doPost(e) {
  var p = {};
  try { p = JSON.parse(e.postData.contents); } catch (x) { p = (e && e.parameter) || {}; }
  return out_(handle_(p));
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function sheet_(name, cols) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (cols) { sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold'); sh.setFrozenRows(1); }
  }
  if (cols && sh.getLastColumn() < cols.length) sh.getRange(1, 1, 1, cols.length).setValues([cols]);
  return sh;
}

function pin_() {
  var sh = sheet_('Settings');
  var v = sh.getRange('A1:B20').getValues();
  for (var i = 0; i < v.length; i++) if (String(v[i][0]).trim().toUpperCase() === 'PIN') return String(v[i][1]).trim();
  sh.getRange('A1:B2').setValues([['Key', 'Value'], ['PIN', '4319']]);
  return '4319';
}

function handle_(p) {
  var lock = LockService.getScriptLock();
  try { lock.waitLock(25000); } catch (e) { return { ok: false, error: 'Sheet busy, try again' }; }
  try {
    if (String(p.pin || '').trim() !== pin_()) return { ok: false, auth: true, error: 'Wrong PIN' };
    var a = p.action || 'list';
    if (a === 'ping') return { ok: true };
    if (a === 'list') return { ok: true, items: readItems_(), rooms: readRooms_() };
    if (a === 'ops') {
      var ops = p.ops || [];
      if (typeof ops === 'string') ops = JSON.parse(ops);
      var res = applyOps_(ops, String(p.by || ''));
      return { ok: true, done: res, items: readItems_(), rooms: readRooms_() };
    }
    return { ok: false, error: 'Unknown action ' + a };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  } finally {
    lock.releaseLock();
  }
}

function readItems_() {
  var sh = sheet_('Items', ITEM_COLS);
  var n = sh.getLastRow();
  if (n < 2) return [];
  var v = sh.getRange(2, 1, n - 1, ITEM_COLS.length).getValues();
  var out = [];
  v.forEach(function (r) {
    if (!r[0]) return;
    out.push({
      id: String(r[0]), upc: String(r[1] || ''), name: String(r[2] || ''), room: String(r[3] || ''), spot: String(r[4] || ''),
      cat: String(r[5] || ''), qty: Number(r[6]) || 0, min: Number(r[7]) || 0, unit: String(r[8] || ''), value: Number(r[9]) || 0,
      notes: String(r[10] || ''), updated: r[11] instanceof Date ? r[11].toISOString() : String(r[11] || ''),
      added: r[12] instanceof Date ? r[12].toISOString() : String(r[12] || ''), by: String(r[13] || '')
    });
  });
  return out;
}

function readRooms_() {
  var sh = sheet_('Rooms', ['Room']);
  var n = sh.getLastRow();
  if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, 1).getValues().map(function (r) { return String(r[0]).trim(); }).filter(String);
}

function doneIds_() {
  var sh = sheet_('Log', LOG_COLS);
  var n = sh.getLastRow();
  var seen = {};
  if (n < 2) return seen;
  var from = Math.max(2, n - 3000);
  sh.getRange(from, 10, n - from + 1, 1).getValues().forEach(function (r) { if (r[0]) seen[String(r[0])] = 1; });
  return seen;
}

function applyOps_(ops, by) {
  var items = sheet_('Items', ITEM_COLS);
  var log = sheet_('Log', LOG_COLS);
  var seen = doneIds_();
  var data = items.getLastRow() > 1 ? items.getRange(2, 1, items.getLastRow() - 1, ITEM_COLS.length).getValues() : [];
  var rowOf = {};
  data.forEach(function (r, i) { if (r[0]) rowOf[String(r[0])] = i; });
  var logRows = [];
  var done = [];
  var now = new Date();
  var dirty = false;

  ops.forEach(function (o) {
    var who = o.by || by;
    if (o.opId && seen[o.opId]) { done.push(o.opId); return; }
    if (o.op === 'upsert' && o.item && o.item.id) {
      var it = o.item;
      var i = rowOf[it.id];
      var row = [it.id, String(it.upc || ''), it.name || '', it.room || '', it.spot || '', it.cat || '', Number(it.qty) || 0, Number(it.min) || 0,
        it.unit || '', Number(it.value) || 0, it.notes || '', now, i == null ? now : data[i][12], who];
      var before = i == null ? 0 : Number(data[i][6]) || 0;
      if (i == null) { data.push(row); rowOf[it.id] = data.length - 1; } else data[i] = row;
      dirty = true;
      if (it.room && readRooms_().map(function (s) { return s.toLowerCase(); }).indexOf(String(it.room).toLowerCase()) === -1) sheet_('Rooms', ['Room']).appendRow([it.room]);
      logRows.push([now, i == null ? 'ADD' : 'EDIT', it.id, String(it.upc || ''), it.name || '', it.room || '', (Number(it.qty) || 0) - before, Number(it.qty) || 0, who, o.opId || '']);
    } else if (o.op === 'adjust' && o.id) {
      var j = rowOf[o.id];
      if (j == null) { done.push(o.opId); return; }
      var q = Math.max(0, (Number(data[j][6]) || 0) + (Number(o.delta) || 0));
      data[j][6] = q; data[j][11] = now; data[j][13] = who;
      dirty = true;
      logRows.push([now, (Number(o.delta) || 0) >= 0 ? 'IN' : 'OUT', o.id, String(data[j][1]), data[j][2], data[j][3], Number(o.delta) || 0, q, who, o.opId || '']);
    } else if (o.op === 'delete' && o.id) {
      var k = rowOf[o.id];
      if (k != null) {
        logRows.push([now, 'DELETE', o.id, String(data[k][1]), data[k][2], data[k][3], -(Number(data[k][6]) || 0), 0, who, o.opId || '']);
        data[k] = null; dirty = true;
        rowOf = {}; data.forEach(function (r, x) { if (r && r[0]) rowOf[String(r[0])] = x; });
      }
    } else if (o.op === 'room' && o.name) {
      var rs = sheet_('Rooms', ['Room']);
      var names = readRooms_();
      var idx = names.map(function (s) { return s.toLowerCase(); }).indexOf(String(o.name).toLowerCase());
      if (o.del) { if (idx > -1) rs.deleteRow(idx + 2); }
      else if (idx === -1) rs.appendRow([o.name]);
      logRows.push([now, o.del ? 'ROOM-' : 'ROOM+', '', '', '', o.name, 0, '', who, o.opId || '']);
    }
    if (o.opId) { seen[o.opId] = 1; done.push(o.opId); }
  });

  if (dirty) {
    var keep = data.filter(function (r) { return r; });
    var old = items.getLastRow() - 1;
    if (keep.length) {
      items.getRange(2, 2, keep.length, 1).setNumberFormat('@');
      items.getRange(2, 1, keep.length, ITEM_COLS.length).setValues(keep.map(function (r) { r[1] = String(r[1]); return r; }));
    }
    if (old > keep.length) items.getRange(keep.length + 2, 1, old - keep.length, ITEM_COLS.length).clearContent();
  }
  if (logRows.length) {
    var start = log.getLastRow() + 1;
    log.getRange(start, 4, logRows.length, 1).setNumberFormat('@');
    log.getRange(start, 1, logRows.length, LOG_COLS.length).setValues(logRows);
  }
  return done;
}

/** Run once from the editor to grant permissions. */
function authorize() { pin_(); readItems_(); readRooms_(); }
