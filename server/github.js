// GitHub star count (cached) and public star verification for Star Quest.
export const REPO = 'truefoundry/trueforge';

const UA = 'trueforge-booth/1.0';

export function createGithub({ token = process.env.GITHUB_TOKEN, fetchImpl = fetch } = {}) {
  const anonHeaders = { 'User-Agent': UA, Accept: 'application/vnd.github+json' };
  const headers = { ...anonHeaders, ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  let cache = { at: 0, stars: null };

  async function gh(path, h = headers) {
    const res = await fetchImpl(`https://api.github.com${path}`, { headers: h, signal: AbortSignal.timeout(8000) });
    return res;
  }

  return {
    async starCount(maxAgeMs = 60_000) {
      if (cache.stars !== null && Date.now() - cache.at < maxAgeMs) return cache.stars;
      try {
        const res = await gh(`/repos/${REPO}`);
        if (res.ok) {
          cache = { at: Date.now(), stars: (await res.json()).stargazers_count };
        }
      } catch { /* keep stale value */ }
      return cache.stars;
    },

    // Returns { status: 'starred' | 'not_starred' | 'no_user' | 'error', message? }
    // Only public stars are visible to this check. Sent without the token: a token that cannot read stars (e.g. an App
    // token without the Starring permission) gets an empty list back, so the lookup must be anonymous.
    async hasStarred(username) {
      if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(username)) return { status: 'no_user' };
      try {
        const userRes = await gh(`/users/${encodeURIComponent(username)}`, anonHeaders);
        if (userRes.status === 404) return { status: 'no_user' };
        if (userRes.status === 403 || userRes.status === 429) return { status: 'error', message: 'GitHub rate limit reached. Ask the booth team to try again in a minute.' };
        if (!userRes.ok) return { status: 'error', message: 'GitHub is not responding.' };
        for (let page = 1; page <= 15; page++) {
          const res = await gh(`/users/${encodeURIComponent(username)}/starred?per_page=100&page=${page}`, anonHeaders);
          if (res.status === 403 || res.status === 429) return { status: 'error', message: 'GitHub rate limit reached. Ask the booth team to try again in a minute.' };
          if (!res.ok) return { status: 'error', message: 'GitHub is not responding.' };
          const list = await res.json();
          if (list.some((r) => r.full_name?.toLowerCase() === REPO)) return { status: 'starred' };
          if (list.length < 100) break;
        }
        return { status: 'not_starred' };
      } catch {
        return { status: 'error', message: 'Could not reach GitHub.' };
      }
    },
  };
}
