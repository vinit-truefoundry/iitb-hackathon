// Saves the Vault Warden agents in TrueForge (standard, hardened, owner): npm run agent
// The booth does the same on every start; run this to push changes without restarting it.
import { agentConfig, createAgent } from '../server/agent.js';

try {
  console.log(`Saved ${(await createAgent({}).sync()).join(', ')}`);
} catch (e) {
  console.error(`Could not save the agents on ${agentConfig().baseUrl}: ${e?.message || e}`);
  process.exit(1);
}
