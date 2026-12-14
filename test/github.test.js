import test from 'node:test';
import assert from 'node:assert/strict';
import { createGithub, REPO } from '../server/github.js';

test('GitHub lookups are anonymous: no Authorization header on star checks or the star count', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url: String(url), auth: init.headers.Authorization });
    const body = url.includes('/starred') ? [{ full_name: REPO }] : url.includes('/repos/') ? { stargazers_count: 7 } : { login: 'fan' };
    return { ok: true, status: 200, json: async () => body };
  };
  const gh = createGithub({ fetchImpl });
  assert.deepEqual(await gh.hasStarred('fan'), { status: 'starred' });
  assert.equal(await gh.starCount(), 7);
  assert.ok(seen.every((c) => c.auth === undefined), 'no Authorization header on any GitHub call');
});
