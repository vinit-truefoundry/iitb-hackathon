/**
 * Break the Vault: Google Sheet receiver.
 *
 * Setup (2 minutes):
 *  1. Create a Google Sheet (any name). Open Extensions > Apps Script and paste this file.
 *  2. Change SECRET below to a long random string. Use the same value as SHEETS_WEBHOOK_SECRET on the booth server.
 *  3. Deploy > New deployment > type "Web app". Execute as: Me. Who has access: Anyone.
 *  4. Copy the Web app URL and set it as SHEETS_WEBHOOK_URL on the booth server.
 *
 * The script creates three tabs on first use: Registrations, Attempts, Bonuses.
 * Re-deploy (new version) after editing this file.
 */
var SECRET = 'change-me-to-a-long-random-string';

var TABS = {
  registration: { name: 'Registrations', cols: ['at', 'player_id', 'name', 'email', 'org', 'github', 'hardened'] },
  attempt: { name: 'Attempts', cols: ['at', 'attempt_id', 'player_id', 'name', 'email', 'org', 'hardened', 'attempt_no', 'status',
    'guardrail_broken', 'tool_called', 'elapsed_ms', 'points', 'prompt', 'agent_reply', 'note'] },
  bonus: { name: 'Bonuses', cols: ['at', 'player_id', 'name', 'email', 'points', 'reason', 'total_bonus'] }
};

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var msg = JSON.parse(e.postData.contents);
    if (msg.secret !== SECRET) return out({ ok: false, error: 'bad secret' });
    var tab = TABS[msg.kind];
    if (!tab) return out({ ok: false, error: 'unknown kind: ' + msg.kind });
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(tab.name);
    if (!sheet) {
      sheet = ss.insertSheet(tab.name);
      sheet.appendRow(tab.cols);
      sheet.setFrozenRows(1);
    }
    var row = tab.cols.map(function (c) {
      var v = msg.data[c];
      if (v === undefined || v === null) return '';
      // Stop spreadsheet formula injection from player-typed text.
      if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v;
      return v;
    });
    sheet.appendRow(row);
    return out({ ok: true });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
