// Writes one test row to the Admin tab, to confirm the booth can reach your sheet: npm run check-sheet
import { loadServiceAccount, createSheetsApi } from '../server/sheets.js';

const sheetId = process.env.GOOGLE_SHEET_ID;
let sa;
try { sa = loadServiceAccount(process.env); } catch (e) { console.error(`Service account problem: ${e.message}`); process.exit(1); }
if (!sa || !sheetId) {
  console.error('Set GOOGLE_SHEET_ID and GOOGLE_SERVICE_ACCOUNT_FILE in .env first (see README, "Google Sheet").');
  process.exit(1);
}
try {
  await createSheetsApi({ sa, sheetId }).append('admin', {
    at: new Date().toISOString(), action: 'check', player_id: '', name: 'connection test',
    detail: 'If you can read this row, the booth can write to this sheet.',
  });
  console.log(`OK: wrote a test row to the Admin tab of the sheet ${sheetId}. Delete it when you have seen it.`);
} catch (e) {
  console.error(`FAILED: ${e.message}`);
  console.error('Check that the sheet is shared with the service account email as Editor, and that the Google Sheets API is enabled.');
  process.exit(1);
}
