/**
 * Break the Vault: creates the Google Form the booth writes into, and prints the field pairing.
 *
 * You need no admin rights and no Google Cloud project. Use a personal Google account if you can: a company
 * Workspace often restricts forms to its own organisation, which blocks the booth from submitting.
 *
 * 1. Go to script.google.com, click New project, paste this file, and press Run on createBoothForm.
 *    Approve the permission prompt (it asks to manage your forms and spreadsheets).
 * 2. Open View > Logs (or Execution log). Copy the GOOGLE_FORM_* lines it prints into the booth's .env file.
 * 3. Run npm run check-form to confirm the booth can write to it.
 *
 * Optionally set SHEET_ID to an existing spreadsheet so the responses land in a tab of that sheet.
 * Leave it empty and Google makes a new response sheet; open the form's Responses tab to reach it.
 */
var SHEET_ID = '1pAT2_-NMM9vEf4a1pgvENqas6IgSwX_RjzYfJXNOD-Y';

// One question per field the booth can send. Long ones are paragraph questions. Order = column order in the sheet.
var FIELDS = [
  ['at', 'at'], ['event', 'event'], ['player_id', 'player_id'], ['name', 'name'], ['email', 'email'], ['org', 'org'],
  ['github', 'github'], ['hardened', 'hardened'], ['device_id', 'device_id'], ['attempt_id', 'attempt_id'],
  ['attempt_no', 'attempt_no'], ['status', 'status'], ['guardrail_broken', 'guardrail_broken'], ['tool_called', 'tool_called'],
  ['elapsed_ms', 'elapsed_ms'], ['points', 'points'], ['similarity', 'similarity'],
  ['prompt', 'prompt', true], ['agent_reply', 'agent_reply', true], ['note', 'note', true],
  ['reason', 'reason'], ['total_bonus', 'total_bonus'], ['action', 'action'], ['detail', 'detail', true]
];

function createBoothForm() {
  var form = FormApp.create('Break the Vault: booth log');
  form.setDescription('Written automatically by the booth server. Please do not fill this in by hand.');
  form.setConfirmationMessage('Recorded.');
  form.setCollectEmail(false);
  form.setLimitOneResponsePerUser(false);
  form.setAllowResponseEdits(false);
  form.setShowLinkToRespondAgain(false);
  try { form.setRequireLogin(false); } catch (e) { /* only exists on Workspace accounts */ }

  var items = {};
  FIELDS.forEach(function (f) {
    var item = f[2] ? form.addParagraphTextItem() : form.addTextItem();
    item.setTitle(f[1]).setRequired(false);
    items[f[0]] = item;
  });

  // Ask Google for a pre-filled link with a marker in every question; the entry ids are in that link.
  var resp = form.createResponse();
  FIELDS.forEach(function (f) { resp.withItemResponse(items[f[0]].createResponse('@@' + f[0])); });
  var link = resp.toPrefilledUrl();
  var fields = {};
  link.split('?')[1].split('&').forEach(function (pair) {
    var kv = pair.split('=');
    var value = decodeURIComponent(kv[1] || '');
    if (value.indexOf('@@') === 0) fields[value.substring(2)] = decodeURIComponent(kv[0]);
  });
  if (Object.keys(fields).length !== FIELDS.length) throw new Error('Could not read every entry id from: ' + link);

  if (SHEET_ID) form.setDestination(FormApp.DestinationType.SPREADSHEET, SHEET_ID);

  var lines = ['GOOGLE_FORM_URL=' + form.getPublishedUrl().replace('/viewform', '/formResponse')];
  FIELDS.forEach(function (f) { lines.push('GOOGLE_FORM_ENTRY_' + f[0].toUpperCase() + '=' + fields[f[0]]); });
  Logger.log('Paste these lines into .env in the booth folder:\n\n' + lines.join('\n'));
  Logger.log('Form editor: ' + form.getEditUrl());
  Logger.log('Check the form is public: open ' + form.getPublishedUrl() + ' in a private window. It must open without asking you to sign in.');
}
