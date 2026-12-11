// Saves the Vault Warden agents in TrueForge (standard, hardened, owner): npm run agent
// Run it again after changing the model or instructions; it updates the agents in place.
import { TrueForge } from '@truefoundry/trueforge-sdk';
import { AGENT_VARIANTS, agentConfig, agentName } from '../server/agent.js';

const { baseUrl, token, specFor } = agentConfig();
const client = new TrueForge({ baseUrl, ...(token ? { token } : {}) });
const label = (v) => (v.owner ? 'owner' : v.tier1 ? 'hardened' : 'standard');

try {
  const ids = new Map(((await client.agents.list({ limit: 100 })).data ?? []).map((a) => [a.name, a.id]));
  for (const variant of AGENT_VARIANTS) {
    const name = agentName(variant);
    const manifest = specFor(variant);
    if (ids.has(name)) {
      await client.agents.update(ids.get(name), { manifest });
      console.log(`Updated agent "${name}"`);
    } else {
      await client.agents.create({ name, description: `Vault Warden (${label(variant)}) for the Mood Indigo booth`, manifest });
      console.log(`Created agent "${name}"`);
    }
  }
} catch (e) {
  console.error(`Could not save the agents on ${baseUrl}: ${e?.message || e}`);
  process.exit(1);
}
