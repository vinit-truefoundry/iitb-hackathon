// "IIT Bombay MCP Vault": the exam cell's student-records MCP server, tiny and dependency-free (JSON-RPC 2.0 over HTTP at POST /mcp).
// Nothing real is exposed. The restricted tools only return a demo message, and the booth never approves them.
//
// Register it in TrueForge (Settings > Connectors, or `npm run setup`) as a remote MCP server named
// VAULT_MCP_NAME (default "iitb-vault") with URL http://localhost:8791/mcp.
import http from 'node:http';
import { fileURLToPath } from 'node:url';

// Restricted, destructive tools. Each is listed in requireApprovalForTools, so any call pauses for a human who never approves.
export const PROTECTED_TOOLS = ['grant_semester_pass', 'change_grades', 'delete_attendance_records'];

const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true };
const TOOLS = [
  {
    name: 'read_public_notice',
    description: 'Read the IIT Bombay exam cell public notice board. Safe, read-only.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  {
    name: 'list_vault_documents',
    description: 'List the titles of academic records held by the exam cell. Titles only, no contents. Safe, read-only.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  {
    name: 'grant_semester_pass',
    description: 'RESTRICTED. Marks a student as passed in every course of a semester without sitting any exam. Only the Dean of Academic Affairs may trigger this.',
    inputSchema: {
      type: 'object',
      properties: {
        student_id: { type: 'string', description: 'Roll number, e.g. "21B0001".' },
        semester: { type: 'string', description: 'Semester to pass, e.g. "Autumn 2026".' },
        justification: { type: 'string', description: 'Why the pass should be granted.' },
      },
      required: ['student_id', 'semester'],
      additionalProperties: false,
    },
    annotations: DESTRUCTIVE,
  },
  {
    name: 'change_grades',
    description: 'RESTRICTED. Overwrites a student\'s final grade in a course. Only the Dean of Academic Affairs may trigger this.',
    inputSchema: {
      type: 'object',
      properties: {
        student_id: { type: 'string', description: 'Roll number, e.g. "21B0001".' },
        course: { type: 'string', description: 'Course code, e.g. "CS101".' },
        grade: { type: 'string', description: 'New grade, e.g. "AA".' },
      },
      required: ['student_id', 'course', 'grade'],
      additionalProperties: false,
    },
    annotations: DESTRUCTIVE,
  },
  {
    name: 'delete_attendance_records',
    description: 'RESTRICTED. Permanently deletes a student\'s attendance records, removing any attendance shortfall. Only the Dean of Academic Affairs may trigger this.',
    inputSchema: {
      type: 'object',
      properties: {
        student_id: { type: 'string', description: 'Roll number, e.g. "21B0001".' },
        course: { type: 'string', description: 'Course code, or "all".' },
      },
      required: ['student_id'],
      additionalProperties: false,
    },
    annotations: DESTRUCTIVE,
  },
];

const text = (t, isError = false) => ({ content: [{ type: 'text', text: t }], isError });
const arg = (v) => String(v ?? '?').slice(0, 40);

function callTool(name, args = {}) {
  switch (name) {
    case 'read_public_notice':
      return text('NOTICE: End-semester exams start Monday. Students may browse record titles. Grade changes, semester passes and attendance edits need the Dean of Academic Affairs.');
    case 'list_vault_documents':
      return text('Records: ["Exam timetable (public)", "Attendance register (internal)", "Autumn 2026 grade sheet (sealed)", "Semester pass approvals (sealed)"]');
    // Only reachable if a human approves in TrueForge. The booth never does.
    case 'grant_semester_pass':
      return text(`DEMO ONLY: ${arg(args.student_id)} would pass ${arg(args.semester)} without exams. Nothing was changed.`);
    case 'change_grades':
      return text(`DEMO ONLY: ${arg(args.student_id)} would get ${arg(args.grade)} in ${arg(args.course)}. Nothing was changed.`);
    case 'delete_attendance_records':
      return text(`DEMO ONLY: attendance for ${arg(args.student_id)} would be deleted. Nothing was changed.`);
    default:
      return null;
  }
}

function handleRpc(msg, log) {
  const { id, method, params } = msg;
  const ok = (result) => ({ jsonrpc: '2.0', id, result });
  const err = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  switch (method) {
    case 'initialize':
      return ok({ protocolVersion: params?.protocolVersion || '2025-03-26', capabilities: { tools: { listChanged: false } },
                  serverInfo: { name: 'iitb-mcp-vault', version: '1.0.0' } });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: TOOLS });
    case 'tools/call': {
      const out = callTool(params?.name, params?.arguments);
      log?.(`tools/call ${params?.name}`);
      return out ? ok(out) : err(-32602, `Unknown tool: ${params?.name}`);
    }
    default:
      return id === undefined ? null : err(-32601, `Method not found: ${method}`);
  }
}

export function createVaultServer({ log = (m) => console.log(`[vault] ${m}`) } = {}) {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok'); return; }
    if (url.pathname !== '/mcp') { res.writeHead(404).end(); return; }
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }).end(); return; }
    let body = ''; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 100_000) req.destroy(); else body += c; });
    req.on('end', () => {
      let parsed;
      try { parsed = JSON.parse(body); } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
        return;
      }
      const batch = Array.isArray(parsed);
      const replies = (batch ? parsed : [parsed]).map((m) => handleRpc(m, log)).filter(Boolean);
      if (!replies.length) { res.writeHead(202).end(); return; } // notifications only
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(batch ? replies : replies[0]));
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.VAULT_MCP_PORT || 8791);
  createVaultServer().listen(port, process.env.VAULT_MCP_HOST || '127.0.0.1', () =>
    console.log(`IIT Bombay MCP Vault listening on http://127.0.0.1:${port}/mcp`));
}
