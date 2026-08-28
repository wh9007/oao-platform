/**
 * Google Apps Script — Discovery write webhook for OAO nav sheet
 *
 * Sheet columns (do not change):
 *   A:ID  B:网站类型  C:网站名称  D:网址  E:网站说明  F:联系邮箱
 *
 * Deploy:
 *   1. Open the Google Sheet → Extensions → Apps Script
 *   2. Paste this file
 *   3. Set SCRIPT property OAO_APPEND_SECRET to a long random string
 *   4. Deploy as Web App: Execute as Me, Who has access: Anyone
 *   5. Put the Web App URL in Worker secret GOOGLE_SHEET_APPEND_URL
 *   6. Put the same secret in Worker secret GOOGLE_SHEET_APPEND_SECRET
 *
 * Optional provenance columns G/H/I can be added manually:
 *   G:SourceType  H:SourceUrl  I:DiscoveredAt
 */

var SHEET_NAME = ''; // empty = active sheet

function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents || '{}');
    var secret = PropertiesService.getScriptProperties().getProperty('OAO_APPEND_SECRET') || '';
    if (!secret || body.secret !== secret) {
      return jsonOut({ ok: false, error: 'unauthorized' });
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = SHEET_NAME ? ss.getSheetByName(SHEET_NAME) : ss.getActiveSheet();
    if (!sheet) return jsonOut({ ok: false, error: 'sheet_not_found' });

    var action = String(body.action || 'append');
    var row = body.row || {};
    var category = String(row.category || 'Other');
    var name = String(row.name || '');
    var url = String(row.url || '');
    var description = String(row.description || '');
    var email = String(row.email || '');

    if (!name || !url) {
      return jsonOut({ ok: false, error: 'name_and_url_required' });
    }

    if (action === 'update') {
      var match = body.match || {};
      var found = findRow_(sheet, match, url);
      if (!found) return jsonOut({ ok: false, error: 'row_not_found_for_update' });
      sheet.getRange(found, 2, found, 6).setValues([[category, name, url, description, email]]);
      maybeWriteProvenance_(sheet, found, row);
      return jsonOut({ ok: true, action: 'update', rowNumber: found });
    }

    // append
    var last = sheet.getLastRow();
    var nextId = 1;
    if (last >= 2) {
      var ids = sheet.getRange(2, 1, last, 1).getValues();
      for (var i = 0; i < ids.length; i++) {
        var n = parseInt(ids[i][0], 10);
        if (n > nextId) nextId = n;
      }
      nextId += 1;
    }

    // dedup by URL / domain-ish
    var existing = findRow_(sheet, { url: url }, url);
    if (existing) {
      return jsonOut({ ok: false, error: 'duplicate_url', rowNumber: existing });
    }

    sheet.appendRow([nextId, category, name, url, description, email]);
    var newRow = sheet.getLastRow();
    maybeWriteProvenance_(sheet, newRow, row);
    return jsonOut({ ok: true, action: 'append', id: nextId, rowNumber: newRow });
  } catch (err) {
    return jsonOut({ ok: false, error: 'exception', message: String(err) });
  }
}

function findRow_(sheet, match, url) {
  var last = sheet.getLastRow();
  if (last < 2) return 0;
  var values = sheet.getRange(2, 1, last, 6).getValues();
  var wantUrl = normalize_(match.url || url || '');
  var wantId = String(match.sheetId || '');
  for (var i = 0; i < values.length; i++) {
    var id = String(values[i][0] || '');
    var cellUrl = normalize_(values[i][3] || '');
    if (wantId && id === wantId) return i + 2;
    if (wantUrl && (cellUrl === wantUrl || cellUrl.indexOf(wantUrl) >= 0 || wantUrl.indexOf(cellUrl) >= 0)) {
      return i + 2;
    }
  }
  return 0;
}

function normalize_(s) {
  return String(s || '').trim().toLowerCase().replace(/\/+$/, '').replace(/^https?:\/\//, '').replace(/^www\./, '');
}

function maybeWriteProvenance_(sheet, rowNumber, row) {
  // Only write if header row has extra columns
  var headers = sheet.getRange(1, 1, 1, Math.max(9, sheet.getLastColumn())).getValues()[0];
  for (var c = 0; c < headers.length; c++) {
    var h = String(headers[c] || '').toLowerCase();
    if (h === 'sourcetype' || h === '来源类型') sheet.getRange(rowNumber, c + 1).setValue(row.sourceType || '');
    if (h === 'sourceurl' || h === '来源网址') sheet.getRange(rowNumber, c + 1).setValue(row.sourceUrl || '');
    if (h === 'discoveredat' || h === '发现时间') sheet.getRange(rowNumber, c + 1).setValue(row.discoveredAt || '');
  }
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
