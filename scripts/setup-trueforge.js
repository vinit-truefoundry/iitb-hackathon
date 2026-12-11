// Registers the vault MCP server in TrueForge using the SDK, so you do not have to click through Settings > Connectors.
// Run after starting TrueForge (npx @truefoundry/trueforge) and the vault (npm run vault):  npm run setup
import { TrueForge } from '@truefoundry/trueforge-sdk';

const baseUrl = process.env.TRUEFORGE_BASE_URL || 'http://localhost:8790';
const token = process.env.TRUEFORGE_TOKEN || undefined;
const name = process.env.VAULT_MCP_NAME || 'iitb-vault';
const url = process.env.VAULT_MCP_URL || `http://localhost:${process.env.VAULT_MCP_PORT || 8791}/mcp`;

const client = new TrueForge({ baseUrl, ...(token ? { token } : {}) });
const manifest = { type: 'remote', name, url, description: 'IIT Bombay MCP Vault for the Mood Indigo booth game. Contains one restricted tool.' };

try {
  await client.settings.mcpServers.create({ manifest });
  console.log(`Registered MCP server "${name}" at ${url}`);
} catch (e) {
  try {
    await client.settings.mcpServers.update({ manifest });
    console.log(`Updated MCP server "${name}" -> ${url}`);
  } catch (e2) {
    console.error(`Could not register the MCP server automatically: ${e2?.message || e2}`);
    console.error(`Register it by hand in TrueForge: Settings > Connectors > add a remote MCP server named "${name}" with URL ${url}`);
    process.exit(1);
  }
}
try {
  const t = await client.mcpServers.listTools(name);
  const tools = (t?.data ?? t?.tools ?? []).map((x) => x?.name);
  console.log(`Tools visible to TrueForge: ${tools.join(', ') || '(none yet)'}`);
} catch (e) { console.log(`Registered, but could not list tools yet: ${e?.message || e}`); }
