// Submits one test response to your Google Form: npm run check-form
import { createFormApi, loadFormConfig } from '../server/sheets.js';

let form;
try { form = loadFormConfig(process.env); } catch (e) { console.error(`Google Form settings problem: ${e.message}`); process.exit(1); }
if (!form) {
  console.error('GOOGLE_FORM_URL is not set in .env. Run apps-script/CreateForm.gs (README, "Google Form"), or: npm run form-fields -- "<pre-filled link>"');
  process.exit(1);
}
try {
  await createFormApi({ form }).submit('admin', {
    at: new Date().toISOString(), action: 'check', name: 'connection test',
    detail: 'If you can read this response, the booth can write to this form.',
  });
  console.log(`OK: submitted a test response (${Object.keys(form.fields).length} paired fields). Open the form's Responses tab to see it, then delete it.`);
} catch (e) {
  console.error(`FAILED: ${e.message}`);
  process.exit(1);
}
