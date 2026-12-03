// Scanner backend
// Sign-in: add a DRIVERS tab with columns  Name | PIN | Role  (Role = admin or driver).
// Assignments: add an ASSIGNMENTS tab with columns  InvoiceNumber | Driver | Stop  (the app fills it in).
// Invoices not listed in ASSIGNMENTS go to the first driver in DRIVERS (driver 1).
// Come-backs (broken / missing pieces, services to redo, $0) are saved to a COMEBACKS tab the app creates.
// After pasting: run "authorize" once, then Deploy → Manage deployments → New version.

const SHEETS = {
  invoices: ['INVOICE', 'INVOICES'],
  items: ['INVOICEITEMS', 'INVOICE ITEMS', 'INVOICE_ITEMS'],
  upcs: ['UPCS', 'UPC'],
  servicesold: ['SERVICESOLD', 'SERVICESSOLD', 'SERVICES SOLD'],
  services: ['SERVICES', 'SERVICE'],
  chargers: ['CHARGERS', 'SUPERCHARGERS', 'CHARGER'],
  deliveries: ['DELIVERIES'],
  drivers: ['DRIVERS'],
  assignments: ['ASSIGNMENTS', 'ASSIGNMENT'],
  locations: ['DRIVER LOCATIONS'],
  log: ['SCAN LOG'],
  comebacks: ['COMEBACKS', 'COME BACKS', 'COME-BACKS', 'COMEBACK'],
  stores: ['STORES', 'STORE'],
  pickups: ['PICKUPS', 'PICKUP', 'STORE PICKUPS']
};
const LOG_NAME = 'SCAN LOG';

const key_ = s => String(s == null ? '' : s).trim().toLowerCase();
function col_(row, re) { const k = Object.keys(row).find(k => re.test(k)); return k ? row[k] : ''; }
function invId_(r) {
  const k = Object.keys(r).find(k => /^invoice/i.test(k)) || Object.keys(r).find(k => /inv/i.test(k));
  return k ? String(r[k]).trim() : '';
}

function findSheet_(ss, names) {
  const want = names.map(n => n.toUpperCase());
  return ss.getSheets().find(s => want.indexOf(s.getName().trim().toUpperCase()) > -1) || null;
}

function ensureCol_(sh, name) {
  const lc = Math.max(1, sh.getLastColumn());
  const h = sh.getRange(1, 1, 1, lc).getValues()[0].map(key_);
  const i = h.findIndex(x => x && x.indexOf(key_(name)) > -1);
  if (i > -1) return i + 1;
  if (lc + 1 > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), 1);
  sh.getRange(1, lc + 1).setValue(name);
  return lc + 1;
}

function read_(ss, names) {
  const sh = findSheet_(ss, names);
  if (!sh) return [];
  const v = sh.getDataRange().getDisplayValues();
  const h = (v.shift() || []).map(k => String(k).trim());
  return v.filter(r => r.join('') !== '').map(r => {
    const o = {};
    h.forEach((k, i) => { if (k) o[k] = r[i]; });
    return o;
  });
}

// ---------- drivers & PIN sign-in ----------
function drivers_(ss) {
  return read_(ss, SHEETS.drivers).map(r => ({
    name: String(col_(r, /name/i)).trim(),
    pin: String(col_(r, /pin|code/i)).trim(),
    role: /admin/i.test(col_(r, /role/i)) ? 'admin' : 'driver'
  })).filter(d => d.name);
}
const authOn_ = ss => drivers_(ss).some(d => d.pin);
function defaultDriver_(list) { return (list.find(d => d.role === 'driver') || list[0] || { name: '' }).name; }

function login_(ss, p) {
  const name = key_(p.name), cache = CacheService.getScriptCache(), fk = 'fail_' + name;
  const fails = +(cache.get(fk) || 0);
  if (fails >= 5) return { ok: false, error: 'Too many wrong PINs. Wait 15 minutes and try again.' };
  const d = drivers_(ss).find(x => key_(x.name) === name);
  if (!d || !d.pin || String(p.pin).trim() !== d.pin) {
    cache.put(fk, String(fails + 1), 900);
    return { ok: false, error: 'Wrong name or PIN.' + (fails + 1 >= 3 ? ' ' + (5 - fails - 1) + ' tries left.' : '') };
  }
  cache.remove(fk);
  const s = Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperty('s_' + s, JSON.stringify({ name: d.name, exp: Date.now() + 30 * 864e5 }));
  return { ok: true, session: s, name: d.name, role: d.role };
}

function user_(ss, p) {
  if (!p.session) return null;
  const v = PropertiesService.getScriptProperties().getProperty('s_' + p.session);
  if (!v) return null;
  const s = JSON.parse(v);
  if (s.exp < Date.now()) return null;
  const d = drivers_(ss).find(x => key_(x.name) === key_(s.name));
  return d && d.pin ? { name: d.name, role: d.role } : null;
}

// ---------- data ----------
function allData_(ss, u) {
  const out = {};
  Object.keys(SHEETS).forEach(k => out[k] = read_(ss, SHEETS[k]));
  out.tabs = ss.getSheets().map(s => s.getName());
  out.me = u;
  const list = drivers_(ss), def = defaultDriver_(list), amap = {};
  const smap = {};
  out.assignments.forEach(r => {
    const id = String(col_(r, /inv/i)).trim(), dr = String(col_(r, /driver/i)).trim(), st = String(col_(r, /^\s*stop/i)).replace(/\D/g, '');
    if (id && dr) amap[id] = dr;
    if (id && st) smap[id] = st;
  });
  out.invoices.forEach(r => {
    const id = invId_(r);
    const old = Object.keys(r).find(k => /driver/i.test(k));
    const cur = amap[id] || (old ? String(r[old]).trim() : '') || def;
    if (old) delete r[old];
    r['Driver'] = cur;
    if (smap[id]) { const sk = Object.keys(r).find(k => /^\s*stop/i.test(k)) || 'Stop'; r[sk] = smap[id]; }
  });
  out.comebacks.forEach(r => {
    const id = String(col_(r, /come.?back.?id|^cb.?id/i)).trim(); if (!id) return;
    const dk = Object.keys(r).find(k => /driver/i.test(k)) || 'Driver';
    if (amap[id]) r[dk] = amap[id];
    if (!String(r[dk] || '').trim()) r[dk] = def;
    if (smap[id]) { const sk = Object.keys(r).find(k => /^\s*stop/i.test(k)) || 'Stop'; r[sk] = smap[id]; }
  });
  out.drivers = list.map(d => ({ Name: d.name, Role: d.role }));
  delete out.assignments;
  if (u && u.role !== 'admin') {
    out.invoices = out.invoices.filter(r => key_(r['Driver']) === key_(u.name));
    const ids = {};
    out.invoices.forEach(r => ids[invId_(r)] = 1);
    out.comebacks = out.comebacks.filter(r => key_(col_(r, /driver/i)) === key_(u.name) || ids[String(col_(r, /^invoice/i)).trim()]);
    out.comebacks.forEach(r => { const id = String(col_(r, /come.?back.?id|^cb.?id/i)).trim(); if (id) ids[id] = 1; });
    ['items', 'servicesold', 'log', 'deliveries'].forEach(k => out[k] = out[k].filter(r => ids[String(col_(r, /inv/i)).trim()]));
    const base = s => String(s || '').trim().replace(/-\d{1,3}$/, ''), bases = {};
    Object.keys(ids).forEach(id => bases[base(id)] = 1);
    out.pickups = out.pickups.filter(r => { const iv = String(col_(r, /inv/i)).trim(), dr = key_(col_(r, /driver/i));
      return iv ? !!bases[base(iv)] : (!dr || dr === key_(u.name)); });
    out.drivers = [];
    out.locations = [];
  }
  return out;
}

function writeLog_(ss, rows, u, skipDupes) {
  let sh = findSheet_(ss, [LOG_NAME]);
  if (!sh) {
    sh = ss.insertSheet(LOG_NAME);
    sh.appendRow(['Timestamp', 'Invoice', 'UPC', 'Model', 'Result', 'Device', 'Driver']);
  }
  const dc = ensureCol_(sh, 'Driver'), w = Math.max(6, dc);
  if (skipDupes) { // copying older scans: leave out rows the SCAN LOG already has (same time, invoice, UPC and result)
    const have = {}, key = (t, inv, upc, res) => [t, String(inv).trim(), String(upc).replace(/^'/, '').trim(), String(res).trim()].join('|');
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues().forEach(r => { const t = r[0] instanceof Date ? r[0].getTime() : Date.parse(r[0]); have[key(t, r[1], r[2], r[4])] = 1; });
    rows = (rows || []).filter(r => !have[key(new Date(r.ts).getTime(), r.invoice || '', r.upc || '', r.result || '')]);
  }
  const vals = (rows || []).map(r => {
    const a = [new Date(r.ts || Date.now()), r.invoice || '', "'" + (r.upc || ''), r.model || '', r.result || '', r.device || ''];
    while (a.length < w) a.push('');
    a[dc - 1] = (skipDupes && r.driver) || (u ? u.name : '');
    return a;
  });
  if (vals.length) sh.getRange(sh.getLastRow() + 1, 1, vals.length, w).setValues(vals);
  return { ok: true, written: vals.length };
}

// Admin: remove a UPC from the UPCS tab (every row with that number).
function deleteUpc_(ss, b) {
  const sh = findSheet_(ss, SHEETS.upcs);
  if (!sh) return { ok: false, error: 'UPCS tab not found' };
  const v = sh.getDataRange().getValues(), h = v[0].map(x => String(x).trim()), cU = h.findIndex(x => /upc/i.test(x));
  if (cU < 0) return { ok: false, error: 'UPCS tab has no UPC column' };
  const n = s => String(s).replace(/\D/g, '').replace(/^0+/, ''), target = n(b.upc);
  if (!target) return { ok: false, error: 'No UPC given' };
  let gone = 0;
  for (let i = v.length - 1; i >= 1; i--) if (n(v[i][cU]) === target) { sh.deleteRow(i + 1); gone++; }
  return { ok: true, deleted: gone };
}

function upsertUpc_(ss, b) {
  const sh = findSheet_(ss, SHEETS.upcs);
  if (!sh) return { ok: false, error: 'UPCS tab not found' };
  const v = sh.getDataRange().getValues();
  const h = v[0].map(x => String(x).trim());
  const col = re => h.findIndex(x => re.test(x));
  const cU = col(/upc/i), cM = col(/model/i), cD = col(/desc/i), cT = col(/date/i);
  const n = s => String(s).replace(/\D/g, '').replace(/^0+/, '');
  const target = n(b.upc);
  for (let i = 1; i < v.length; i++) {
    if (n(v[i][cU]) === target) {
      if (cM > -1) sh.getRange(i + 1, cM + 1).setValue(b.model);
      if (cD > -1 && b.desc) sh.getRange(i + 1, cD + 1).setValue(b.desc);
      return { ok: true, updated: true };
    }
  }
  const row = h.map(() => '');
  if (cU > -1) row[cU] = "'" + String(b.upc).replace(/\D/g, '');
  if (cM > -1) row[cM] = b.model;
  if (cD > -1) row[cD] = b.desc || '';
  if (cT > -1) row[cT] = new Date();
  sh.appendRow(row);
  return { ok: true, added: true };
}

function service_(ss, p) {
  const sh = findSheet_(ss, SHEETS.servicesold);
  if (!sh) return { ok: false, error: 'SERVICESSOLD tab not found' };
  const v = sh.getDataRange().getValues();
  const h = v[0].map(x => String(x).trim());
  const col = re => h.findIndex(x => re.test(x));
  const cId = col(/^id$/i), cInv = col(/inv/i), cS = col(/serv/i), cA = col(/amount|price|total/i), cD = col(/date/i), cSt = col(/status/i);
  if (cId < 0) return { ok: false, error: 'SERVICESSOLD needs an ID column' };
  if (p.op === 'add') {
    let max = 0;
    for (let i = 1; i < v.length; i++) { const n = parseFloat(v[i][cId]); if (!isNaN(n) && n > max) max = n; }
    const row = h.map(() => '');
    const nid = p.newId && !v.slice(1).some(r => String(r[cId]).trim() === String(p.newId).trim()) ? String(p.newId) : String(max + 1);
    row[cId] = nid;
    if (cInv > -1) row[cInv] = p.invoice;
    if (cS > -1) row[cS] = p.serviceId;
    if (cA > -1) row[cA] = p.amount || '';
    if (cD > -1) row[cD] = new Date();
    if (cSt > -1) row[cSt] = p.status || '';
    sh.appendRow(row);
    return { ok: true, id: nid };
  }
  for (let i = 1; i < v.length; i++) {
    if (String(v[i][cId]).trim() !== String(p.id).trim()) continue;
    if (cInv > -1 && String(v[i][cInv]).trim() !== String(p.invoice).trim()) continue;
    if (p.op === 'delete') { sh.deleteRow(i + 1); return { ok: true, deleted: true }; }
    if (cS > -1) sh.getRange(i + 1, cS + 1).setValue(p.serviceId);
    if (cA > -1) sh.getRange(i + 1, cA + 1).setValue(p.amount || '');
    if (cSt > -1) sh.getRange(i + 1, cSt + 1).setValue(p.status || '');
    return { ok: true, updated: true };
  }
  return { ok: false, error: 'Service row not found. Tap Refresh and try again.' };
}

function proof_(ss, b, u) {
  const it = DriveApp.getFoldersByName('Delivery Proofs');
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder('Delivery Proofs');
  const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd-HHmmss');
  const save = (dataUrl, name) => {
    const m = String(dataUrl || '').match(/^data:(image\/[\w+]+);base64,(.+)$/);
    if (!m) return '';
    return folder.createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name)).getUrl();
  };
  const photo = save(b.photo, b.invoice + '-photo-' + stamp + '.jpg');
  const sig = save(b.signature, b.invoice + '-signature-' + stamp + '.png');
  let sh = findSheet_(ss, SHEETS.deliveries);
  if (!sh) { sh = ss.insertSheet('DELIVERIES'); sh.appendRow(['Timestamp', 'Invoice', 'Customer', 'Received by', 'Photo', 'Signature', 'Driver']); }
  const dc = ensureCol_(sh, 'Driver'), w = Math.max(6, dc);
  const row = [new Date(), b.invoice, b.customer || '', b.receiver || '', photo, sig];
  while (row.length < w) row.push('');
  row[dc - 1] = u ? u.name : '';
  sh.appendRow(row);
  writeLog_(ss, [{ invoice: b.invoice, result: 'DELIVERY_COMPLETE', device: b.device || '' }], u);
  return { ok: true, photo, sig };
}

function hasProof_(ss, p) {
  const r = read_(ss, SHEETS.deliveries).filter(x => String(x['Invoice']).trim() === String(p.invoice).trim()).pop();
  return { ok: true, found: !!r, photo: r ? r['Photo'] : '', sig: r ? r['Signature'] : '' };
}

function loc_(ss, p, u) {
  if (!u) return { ok: false, error: 'Sign-in is not set up' };
  let sh = findSheet_(ss, SHEETS.locations);
  if (!sh) { sh = ss.insertSheet('DRIVER LOCATIONS'); sh.appendRow(['Name', 'Lat', 'Lon', 'Updated']); }
  const v = sh.getDataRange().getValues();
  const row = [u.name, +p.lat, +p.lon, "'" + new Date().toISOString()];
  for (let i = 1; i < v.length; i++) {
    if (key_(v[i][0]) === key_(u.name)) { sh.getRange(i + 1, 1, 1, 4).setValues([row]); return { ok: true }; }
  }
  sh.appendRow(row);
  return { ok: true };
}

function assign_(ss, p) {
  let sh = findSheet_(ss, SHEETS.assignments);
  if (!sh) { sh = ss.insertSheet('ASSIGNMENTS'); sh.appendRow(['InvoiceNumber', 'Driver']); }
  const v = sh.getDataRange().getValues();
  const h = v[0].map(x => String(x).trim());
  let ic = h.findIndex(x => /inv/i.test(x)), dc = h.findIndex(x => /driver/i.test(x));
  if (ic < 0) ic = 0;
  if (dc < 0) dc = 1;
  for (let i = 1; i < v.length; i++) {
    if (String(v[i][ic]).trim() === String(p.invoice).trim()) {
      if (!p.driver) sh.deleteRow(i + 1); else sh.getRange(i + 1, dc + 1).setValue(p.driver);
      return { ok: true };
    }
  }
  if (p.driver) { const row = h.map(() => ''); row[ic] = p.invoice; row[dc] = p.driver; sh.appendRow(row); }
  return { ok: true };
}

function stops_(ss, p) {
  const rows = JSON.parse(p.rows || '[]');
  let sh = findSheet_(ss, SHEETS.assignments);
  if (!sh) { sh = ss.insertSheet('ASSIGNMENTS'); sh.appendRow(['InvoiceNumber', 'Driver', 'Stop']); }
  const lc = Math.max(1, sh.getLastColumn());
  const h = sh.getRange(1, 1, 1, lc).getValues()[0].map(x => String(x).trim());
  let ic = h.findIndex(x => /inv/i.test(x)), dc = h.findIndex(x => /driver/i.test(x));
  if (ic < 0) { ic = 0; sh.getRange(1, 1).setValue('InvoiceNumber'); }
  if (dc < 0) { dc = ensureCol_(sh, 'Driver') - 1; }
  const sc = ensureCol_(sh, 'Stop') - 1;
  const w = Math.max(sh.getLastColumn(), ic + 1, dc + 1, sc + 1);
  const v = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, w).getValues() : [];
  const at = {};
  v.forEach((r, i) => { const id = String(r[ic]).trim(); if (id) at[id] = i; });
  const add = [];
  rows.forEach(r => {
    const id = String(r.invoice || '').trim(); if (!id) return;
    if (id in at) {
      const row = v[at[id]];
      if (r.driver) row[dc] = r.driver;
      row[sc] = r.stop === '' || r.stop == null ? '' : +r.stop;
    } else {
      const row = new Array(w).fill('');
      row[ic] = id; row[dc] = r.driver || ''; row[sc] = r.stop === '' || r.stop == null ? '' : +r.stop;
      add.push(row);
    }
  });
  if (v.length) sh.getRange(2, 1, v.length, w).setValues(v);
  if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, w).setValues(add);
  return { ok: true, saved: rows.length };
}

// Invoice note: saved in a "Note" column on the Invoice tab (added automatically). You can also type notes there by hand.
function note_(ss, p) {
  const sh = findSheet_(ss, SHEETS.invoices);
  if (!sh) return { ok: false, error: 'Invoice tab not found' };
  const nc = ensureCol_(sh, 'Note');
  const v = sh.getDataRange().getValues(), h = v[0].map(x => String(x).trim());
  let ic = h.findIndex(x => /^invoice/i.test(x)); if (ic < 0) ic = h.findIndex(x => /inv/i.test(x)); if (ic < 0) ic = 0;
  const want = String(p.invoice || '').trim();
  for (let i = 1; i < v.length; i++) {
    if (String(v[i][ic]).trim() === want) { sh.getRange(i + 1, nc).setValue(String(p.note || '').slice(0, 500)); return { ok: true, noted: true }; }
  }
  return { ok: false, error: 'Invoice ' + want + ' not found in the Invoice tab' };
}

// Store pickups (transfers from a store, picked up before the deliveries): the "PICKUPS" tab.
// Columns: ID | Date | Store | Address | Items | Invoice | Driver | Done | CreatedBy | Timestamp. You can also type rows there by hand.
function pickup_(ss, p, u) {
  let sh = findSheet_(ss, SHEETS.pickups);
  const head = ['ID', 'Date', 'Store', 'Address', 'Items', 'Invoice', 'Driver', 'Done', 'CreatedBy', 'Timestamp'];
  if (!sh) { sh = ss.insertSheet('PICKUPS'); sh.appendRow(head); }
  const op = String(p.op || 'add'), id = String(p.id || '').trim();
  if (op === 'add') {
    const cols = head.map(n => ensureCol_(sh, n)), w = Math.max(sh.getLastColumn(), ...cols), row = new Array(w).fill('');
    const val = { ID: id || 'PU' + Date.now(), Date: p.date || '', Store: p.store || '', Address: p.address || '', Items: p.items || '', Invoice: p.invoice || '',
      Driver: p.driver || '', Done: '', CreatedBy: u ? u.name : '', Timestamp: new Date() };
    if (!val.Address && !val.Store) return { ok: false, error: 'Add an address or a store' };
    head.forEach((n, i) => row[cols[i] - 1] = val[n]);
    sh.getRange(sh.getLastRow() + 1, 1, 1, w).setValues([row]);
    return { ok: true, pickup: true, id: val.ID };
  }
  const v = sh.getDataRange().getValues(), h = v[0].map(key_), ic = h.indexOf('id');
  if (ic < 0) return { ok: false, error: 'The PICKUPS tab has no ID column' };
  for (let i = 1; i < v.length; i++) {
    if (String(v[i][ic]).trim() !== id) continue;
    if (op === 'remove') { sh.deleteRow(i + 1); return { ok: true, pickup: true }; }
    if (op === 'done') { sh.getRange(i + 1, ensureCol_(sh, 'Done')).setValue(String(p.done) === '1' ? 'Yes' : ''); return { ok: true, pickup: true }; }
  }
  return { ok: false, error: 'Pickup ' + id + ' not found in the PICKUPS tab' };
}

function comeback_(ss, p, u) {
  if (!p.invoice) return { ok: false, error: 'Missing invoice number' };
  let sh = findSheet_(ss, SHEETS.comebacks);
  const head = ['Timestamp', 'ComebackID', 'Invoice', 'Date', 'Customer', 'Address', 'Items', 'Services', 'Reason', 'Note', 'Driver', 'Amount', 'CreatedBy'];
  if (!sh) { sh = ss.insertSheet('COMEBACKS'); sh.appendRow(head); }
  const cols = {};
  head.forEach(h => cols[h] = ensureCol_(sh, h));
  const w = sh.getLastColumn();
  const n = read_(ss, SHEETS.comebacks).filter(r => String(col_(r, /^invoice/i)).trim() === String(p.invoice).trim()).length;
  const id = String(p.invoice).trim() + '-CB' + (n + 1);
  const row = new Array(w).fill('');
  const put = (h, v) => { row[cols[h] - 1] = v; };
  put('Timestamp', new Date()); put('ComebackID', id); put('Invoice', p.invoice); put('Date', p.date || '');
  put('Customer', p.customer || ''); put('Address', p.address || ''); put('Items', p.items || ''); put('Services', p.services || '');
  put('Reason', p.reason || ''); put('Note', p.note || ''); put('Driver', p.driver || ''); put('Amount', 0); put('CreatedBy', u ? u.name : '');
  sh.getRange(sh.getLastRow() + 1, 1, 1, w).setValues([row]);
  writeLog_(ss, [{ invoice: p.invoice, model: p.items || '', result: 'COMEBACK ' + id + (p.reason ? ' · ' + p.reason : '') }], u);
  return { ok: true, id };
}

// Checks a Firebase sign-in sent by the app (app on Firebase) and returns the person: { name, role }.
const FB_API_KEY = 'AIzaSyA84AwmdLtLvetEsK1VQ9529KyOFiRBpAk';
function fbUser_(tok) {
  const c = CacheService.getScriptCache(), k = 'fbt_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, tok)).slice(0, 22);
  const hit = c.get(k); if (hit) return JSON.parse(hit);
  const r = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + FB_API_KEY, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true, payload: JSON.stringify({ idToken: tok })
  });
  if (r.getResponseCode() !== 200) return null;
  const us = (JSON.parse(r.getContentText()).users || [])[0], m = us && String(us.email || '').match(/^driver-(.+)@scancheck\.app$/i);
  if (!m || us.disabled) return null;
  const u = { name: m[1].replace(/-/g, ' ').toUpperCase(), role: 'admin' };
  c.put(k, JSON.stringify(u), 1800);
  return u;
}

function authorize() {
  UrlFetchApp.fetch('https://www.googleapis.com/discovery/v1/apis', { muteHttpExceptions: true });
  DriveApp.createFolder('scanner-permission-test').setTrashed(true);
  PropertiesService.getScriptProperties().getKeys();
  CacheService.getScriptCache().get('x');
  SpreadsheetApp.getActiveSpreadsheet();
}

// ---------- routing ----------
function respond_(out, cb) {
  if (cb) return ContentService.createTextOutput(cb + '(' + JSON.stringify(out) + ')').setMimeType(ContentService.MimeType.JAVASCRIPT);
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function handle_(p) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  try {
    const on = authOn_(ss);
    if (p.action === 'config') return { ok: true, config: true, auth: on, drivers: on ? drivers_(ss).filter(d => d.pin).map(d => d.name) : [] };
    if (p.action === 'login') return login_(ss, p);
    let u = null;
    if (p.fbToken) {
      // a change made in the app while it runs on Firebase, copied here; signed with the Firebase sign-in
      u = fbUser_(p.fbToken);
      if (!u) return { ok: false, error: 'Firebase sign-in not accepted (token). Sign out and in again in the app.' };
      if (['log', 'logBackfill', 'note', 'service', 'comeback', 'upsertUpc', 'deleteUpc', 'assign', 'stops', 'pickup', 'proof'].indexOf(p.action) < 0) return { ok: false, error: 'Not allowed for Firebase copies.' };
    } else if (on) {
      u = user_(ss, p);
      if (!u) return { ok: false, auth: true, error: 'Please sign in again.' };
    }
    const admin = !u || u.role === 'admin';
    if (p.action === 'upsertUpc') return upsertUpc_(ss, p);
    if (p.action === 'deleteUpc') return admin ? deleteUpc_(ss, p) : { ok: false, error: 'Only admins can delete UPCs.' };
    if (p.action === 'service') return service_(ss, p);
    if (p.action === 'proof') return proof_(ss, p, u);
    if (p.action === 'hasProof') return hasProof_(ss, p);
    if (p.action === 'log') return writeLog_(ss, JSON.parse(p.rows || '[]'), u);
    if (p.action === 'logBackfill') return writeLog_(ss, JSON.parse(p.rows || '[]'), u, true);
    if (p.action === 'loc') return loc_(ss, p, u);
    if (p.action === 'assign') return admin ? assign_(ss, p) : { ok: false, error: 'Only admins can reassign invoices.' };
    if (p.action === 'comeback') return comeback_(ss, p, u);
    if (p.action === 'note') return note_(ss, p);
    if (p.action === 'pickup') return pickup_(ss, p, u);
    if (p.action === 'stops') return admin ? stops_(ss, p) : { ok: false, error: 'Only admins can change stop order.' };
    return allData_(ss, u);
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

function doGet(e) {
  const p = (e && e.parameter) || {};
  return respond_(handle_(p), p.callback);
}

function doPost(e) {
  const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  if (body.rows) body.rows = JSON.stringify(body.rows);
  if (!body.action) body.action = 'log';
  return respond_(handle_(body));
}

// ---------- automatic push: sheet → Firebase ----------
// Every 10 minutes, new or changed rows in Invoice, InvoiceItems, ServicesSold, Services, UPCS, Chargers, stores and PICKUPS
// are copied to Firebase, so the app updates even when nobody has it open.
// Set up once: reload the sheet, then menu Scan-Check → "Set up Firebase auto-push" and enter your app name + PIN.
// Like the in-app copy: a driver or stop set in the app is never overwritten, a note typed in the app is only replaced
// when the sheet has a note for that invoice, and a pickup is only copied once ("picked up" is kept in the app).
const FB_PROJECT = 'scanner-5ec16';
const FB_KEY = 'AIzaSyA84AwmdLtLvetEsK1VQ9529KyOFiRBpAk';

const FB_HASH_TAB = 'FB SYNC';

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Scan-Check')
    .addItem('Set up Firebase auto-push', 'setupFirebasePush')
    .addItem('Push to Firebase now', 'pushNowMenu_')
    .addItem('Firebase push status', 'pushStatusMenu_')
    .addItem('Turn off auto-push', 'stopFirebasePush')
    .addToUi();
}

function setupFirebasePush() {
  const ui = SpreadsheetApp.getUi(), P = PropertiesService.getScriptProperties();
  const n = ui.prompt('Firebase auto-push', 'Your name as you sign in to the app (an admin, e.g. KJ):', ui.ButtonSet.OK_CANCEL);
  if (n.getSelectedButton() !== ui.Button.OK || !n.getResponseText().trim()) return;
  const p = ui.prompt('Firebase auto-push', 'Your app PIN:', ui.ButtonSet.OK_CANCEL);
  if (p.getSelectedButton() !== ui.Button.OK || !p.getResponseText().trim()) return;
  P.setProperties({ FB_NAME: n.getResponseText().trim(), FB_PIN: p.getResponseText().trim() });
  try { fbToken_(true); } catch (e) { ui.alert('Could not sign in to Firebase: ' + e.message + '\nCheck the name and PIN you use in the app, then try again.'); return; }
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'pushToFirebase').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('pushToFirebase').timeBased().everyMinutes(10).create();
  const r = pushToFirebase();
  ui.alert('Auto-push is on (every 10 minutes).\n\nFirst push: ' + r);
}
function stopFirebasePush() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'pushToFirebase').forEach(t => ScriptApp.deleteTrigger(t));
  SpreadsheetApp.getUi().alert('Auto-push is off.');
}
function pushNowMenu_() { SpreadsheetApp.getUi().alert(pushToFirebase()); }
function pushStatusMenu_() {
  const P = PropertiesService.getScriptProperties(), on = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'pushToFirebase');
  SpreadsheetApp.getUi().alert('Auto-push is ' + (on ? 'ON (every 10 minutes)' : 'OFF') + '.\nLast run: ' + (P.getProperty('FB_LAST') || 'never'));
}

const fbIdGs_ = s => (String(s == null ? '' : s).trim().replace(/[\/#\[\]?*]/g, '_').replace(/^\.+$/, '_').slice(0, 300)) || '_';
function pickGs_(row, res) {
  const ks = Object.keys(row);
  for (const r of res) { const k = ks.find(k => r.test(k)); if (k) return String(row[k] == null ? '' : row[k]).trim(); }
  return '';
}

function fbToken_(fresh) {
  const P = PropertiesService.getScriptProperties(), C = CacheService.getScriptCache();
  if (!fresh) { const t = C.get('fb_tok'); if (t) return t; }
  const name = P.getProperty('FB_NAME'), pin = P.getProperty('FB_PIN');
  if (!name || !pin) throw new Error('not set up — use Scan-Check → Set up Firebase auto-push');
  const email = 'driver-' + (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'x') + '@scancheck.app';
  const r = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + FB_KEY, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ email: email, password: 'scanchk-' + pin, returnSecureToken: true })
  });
  const j = JSON.parse(r.getContentText() || '{}');
  if (!j.idToken) throw new Error(((j.error && j.error.message) || 'sign-in failed').replace(/_/g, ' ').toLowerCase());
  C.put('fb_tok', j.idToken, 3000);
  return j.idToken;
}

// The same document ids the app uses when it copies from the sheet.
function fbDocs_(ss) {
  const d = allData_(ss, null), docs = {}, cnt = {};
  const put = (col, id, row, keep, once) => { docs[col + '/' + id] = { col: col, id: id, row: row, keep: keep, once: once }; };
  const dup = k => { cnt[k] = (cnt[k] || 0) + 1; return fbIdGs_(k + (cnt[k] > 1 ? '#' + cnt[k] : '')); };
  d.invoices.forEach(r => { const id = invId_(r); if (!id) return; const row = Object.assign({}, r, { Invoice: id }); put('invoices', fbIdGs_(id), row, true); });
  d.items.forEach(r => { const id = invId_(r), m = pickGs_(r, [/model/i, /sku/i, /part/i, /item/i]); if (id && m) put('items', dup(id + '|' + m.toUpperCase()), r); });
  d.upcs.forEach(r => { const u = pickGs_(r, [/upc/i, /barcode/i, /ean/i, /code/i]); if (u.replace(/\D/g, '').replace(/^0+/, '')) put('upcs', fbIdGs_(u.replace(/\D/g, '')), r); });
  d.servicesold.forEach(r => { const id = pickGs_(r, [/^id$/i]); put('servicesold', id ? fbIdGs_(id) : dup('svc|' + JSON.stringify(r)), r); });
  d.services.forEach(r => { const c = pickGs_(r, [/code/i, /id$/i, /sku/i, /serv/i]); if (c) put('services', fbIdGs_(c), r); });
  d.chargers.forEach(r => put('chargers', dup('ch|' + (pickGs_(r, [/name|title/i]) || JSON.stringify(r))), r));
  d.stores.forEach(r => { const n = pickGs_(r, [/^srt/i, /store|^no\b|num|#/i]).replace(/\D/g, '').replace(/^0+(?=\d)/, ''); if (n) put('stores', fbIdGs_(n), r); });
  d.pickups.forEach(r => { const id = pickGs_(r, [/^id$/i]); if (id) put('pickups', fbIdGs_(id), r, false, true); });
  return docs;
}

const fbPath_ = k => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : '`' + k.replace(/\\/g, '\\\\').replace(/`/g, '\\`') + '`';
function fbFields_(row, skip) {
  const f = {};
  Object.keys(row).forEach(k => { if (k && !(skip && skip(k))) f[k] = { stringValue: String(row[k] == null ? '' : row[k]) }; });
  return f;
}

function pushToFirebase() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return 'Skipped: another push is running.';
  const P = PropertiesService.getScriptProperties();
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet(), docs = fbDocs_(ss);
    let hs = ss.getSheetByName(FB_HASH_TAB);
    if (!hs) { hs = ss.insertSheet(FB_HASH_TAB); hs.hideSheet(); hs.getRange(1, 1, 1, 2).setValues([['Doc', 'Hash']]); }
    const old = {}, hv = hs.getLastRow() > 1 ? hs.getRange(2, 1, hs.getLastRow() - 1, 2).getValues() : [];
    hv.forEach(r => old[r[0]] = r[1]);
    const hash = o => Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(o), Utilities.Charset.UTF_8));
    const changed = [], now = {};
    Object.keys(docs).forEach(k => { now[k] = hash(docs[k].row); if (old[k] !== now[k]) changed.push(docs[k]); });
    if (!changed.length) { P.setProperty('FB_LAST', new Date().toLocaleString() + ' — up to date'); return 'Up to date — nothing new in the sheet.'; }
    const base = 'projects/' + FB_PROJECT + '/databases/(default)/documents/';
    const keepK = row => k => /driver/i.test(k) || /^\s*stop/i.test(k) || (/^\s*notes?\s*$/i.test(k) && !String(row[k] == null ? '' : row[k]).trim());
    const creates = [], writes = [];
    changed.forEach(c => {
      const name = base + c.col + '/' + c.id;
      if (c.once) creates.push({ update: { name: name, fields: fbFields_(c.row) }, currentDocument: { exists: false } });
      else if (c.keep) {
        // new invoice: create it with its driver and stop; existing invoice: update everything except driver and stop
        creates.push({ update: { name: name, fields: fbFields_(c.row) }, currentDocument: { exists: false } });
        const f = fbFields_(c.row, keepK(c.row));
        writes.push({ update: { name: name, fields: f }, updateMask: { fieldPaths: Object.keys(f).map(fbPath_) } });
      } else writes.push({ update: { name: name, fields: fbFields_(c.row) } });
    });
    const tok = fbToken_();
    const send = list => {
      let fails = 0;
      for (let i = 0; i < list.length; i += 400) {
        const r = UrlFetchApp.fetch('https://firestore.googleapis.com/v1/' + base.replace(/\/$/, '') + ':batchWrite', {
          method: 'post', contentType: 'application/json', muteHttpExceptions: true,
          headers: { Authorization: 'Bearer ' + tok }, payload: JSON.stringify({ writes: list.slice(i, i + 400) })
        });
        if (r.getResponseCode() !== 200) throw new Error('Firebase said ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 200));
        (JSON.parse(r.getContentText()).status || []).forEach(s => { if (s.code) fails++; });
      }
      return fails;
    };
    send(creates);              // fails harmlessly for invoices that already exist
    const bad = send(writes);
    if (bad) throw new Error(bad + ' rows were refused — is your app account an active member?');
    const out = Object.keys(now).map(k => [k, now[k]]);
    hs.getRange(2, 1, Math.max(hs.getLastRow() - 1, 1), 2).clearContent();
    if (out.length) hs.getRange(2, 1, out.length, 2).setValues(out);
    const newInv = changed.filter(c => c.keep).length;
    const msg = changed.length + ' new or changed rows pushed' + (newInv ? ' (' + newInv + ' invoice' + (newInv === 1 ? '' : 's') + ')' : '') + '.';
    P.setProperty('FB_LAST', new Date().toLocaleString() + ' — ' + msg);
    return msg;
  } catch (e) {
    CacheService.getScriptCache().remove('fb_tok');
    const msg = 'Push failed: ' + e.message;
    P.setProperty('FB_LAST', new Date().toLocaleString() + ' — ' + msg);
    return msg;
  } finally { lock.releaseLock(); }
}
