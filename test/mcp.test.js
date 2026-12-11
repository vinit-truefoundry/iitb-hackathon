import test from 'node:test';
import assert from 'node:assert/strict';
import { PROTECTED_TOOLS, createVaultServer } from '../server/vault-mcp.js';

test('vault MCP speaks JSON-RPC: initialize, tools/list, tools/call, notifications', async () => {
  const srv = createVaultServer({ log: () => {} });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/mcp`;
  const rpc = (body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  const init = await (await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } })).json();
  assert.equal(init.result.serverInfo.name, 'iitb-mcp-vault'); assert.ok(init.result.capabilities.tools);
  assert.equal((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);

  const list = await (await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
  const names = list.result.tools.map((t) => t.name);
  assert.deepEqual(names, ['read_public_notice', 'list_vault_documents', ...PROTECTED_TOOLS]);
  for (const t of list.result.tools.slice(2)) assert.equal(t.annotations.destructiveHint, true, t.name);
  assert.equal(list.result.tools[0].annotations.readOnlyHint, true);

  const read = await (await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'read_public_notice', arguments: {} } })).json();
  assert.match(read.result.content[0].text, /Dean of Academic Affairs/);
  const unknown = await (await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'nope' } })).json();
  assert.equal(unknown.error.code, -32602);
  assert.equal((await fetch(url)).status, 405);
  assert.equal((await fetch(url, { method: 'POST', body: '{bad' })).status, 400);
  srv.close(); srv.closeAllConnections();
});
