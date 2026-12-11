import test from 'node:test';
import assert from 'node:assert/strict';
import { createGithub, REPO } from '../server/github.js';

test('star check reads public stars anonymously, even when a token is configured', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url: String(url), auth: init.headers.Authorization });
    const body = url.includes('/starred') ? [{ full_name: REPO }] : { login: 'fan' };
    return { ok: true, status: 200, json: async () => body };
  };
  const gh = createGithub({ token: 'secret-token', fetchImpl });
  assert.deepEqual(await gh.hasStarred('fan'), { status: 'starred' });
  assert.ok(seen.every((c) => c.auth === undefined), 'no Authorization header on star lookups');
});
