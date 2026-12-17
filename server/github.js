// GitHub star count (cached) and public star verification for Star Quest.
export const REPO = 'truefoundry/trueforge';

const UA = 'trueforge-booth/1.0';

export function createGithub({ fetchImpl = fetch } = {}) {
  // Anonymous on purpose: the truefoundry org forbids classic PATs (403), so a GITHUB_TOKEN silently broke the count.
  const anonHeaders = { 'User-Agent': UA, Accept: 'application/vnd.github+json' };
  let cache = { at: 0, stars: null };

  async function gh(path) {
    return fetchImpl(`https://api.github.com${path}`, { headers: anonHeaders, signal: AbortSignal.timeout(8000) });
  }

  return {
    // Anonymous calls share a 60/hour limit per IP, so the cache is 5 min to leave room for star checks.
    async starCount(maxAgeMs = 300_000) {
      if (cache.stars !== null && Date.now() - cache.at < maxAgeMs) return cache.stars;
      try {
        const res = await gh(`/repos/${REPO}`);
        if (res.ok) cache = { at: Date.now(), stars: (await res.json()).stargazers_count };
        else {
          console.log(`GitHub star count failed: HTTP ${res.status}`);
          // A shared host IP (Railway) burns the anonymous limit; ungh.cc serves the same count, slightly cached.
          const alt = await fetchImpl(`https://ungh.cc/repos/${REPO}`, { signal: AbortSignal.timeout(8000) });
          if (alt.ok) cache = { at: Date.now(), stars: (await alt.json()).repo.stars };
        }
      } catch (e) { console.log(`GitHub star count failed: ${e.message}`); }
      return cache.stars;
    },

    // Returns { status: 'starred' | 'not_starred' | 'no_user' | 'error', message? }
    // Only public stars are visible to this check. Sent without the token: a token that cannot read stars (e.g. an App
    // token without the Starring permission) gets an empty list back, so the lookup must be anonymous.
    async hasStarred(username) {
      if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(username)) return { status: 'no_user' };
      try {
        const userRes = await gh(`/users/${encodeURIComponent(username)}`);
        if (userRes.status === 404) return { status: 'no_user' };
        if (userRes.status === 403 || userRes.status === 429) return { status: 'error', message: 'GitHub rate limit reached. Ask the booth team to try again in a minute.' };
        if (!userRes.ok) return { status: 'error', message: 'GitHub is not responding.' };
        for (let page = 1; page <= 15; page++) {
          const res = await gh(`/users/${encodeURIComponent(username)}/starred?per_page=100&page=${page}`);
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
