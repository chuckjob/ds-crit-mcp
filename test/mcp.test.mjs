// Spawns the MCP server and exercises it over stdio JSON-RPC (no Figma token
// needed: uses lint_node with a fixture, plus suggest_component / explain_rule).
// Run: node test/mcp.test.mjs   (or: npm test)
import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const fixture = JSON.parse(readFileSync(resolve(repo, 'test/fixtures/sample-frame.json'), 'utf8'));

// Isolate the findings log to a temp dir so the test never touches ~/.ds-crit.
const logDir = resolve(tmpdir(), 'ds-crit-test-log');
rmSync(logDir, { recursive: true, force: true });

const srv = spawn('node', [resolve(repo, 'src/mcp/server.mjs')], {
  stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, DS_CRIT_LOG_DIR: logDir },
});

const responses = new Map();
let buf = '';
srv.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (line.trim()) { const m = JSON.parse(line); if (m.id !== undefined) responses.set(m.id, m); }
  }
});

const send = (o) => srv.stdin.write(JSON.stringify(o) + '\n');
const call = (id, name, args) => send({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });

send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
send({ jsonrpc: '2.0', method: 'notifications/initialized' });
send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
call(3, 'lint_node', { node: fixture });
call(4, 'suggest_component', { query: 'segmented selector tabs toggle' });
call(5, 'explain_rule', { id: 'token/unbound-fill' });
call(6, 'suggest_component', { query: 'kebab overflow actions' });
call(7, 'suggest_component', { query: 'icon only button no label' });
call(8, 'suggest_component', { query: 'navigate to a url page route' });
call(9, 'drift_patterns', { days: 0 });

await new Promise((r) => setTimeout(r, 900));
srv.stdin.end(); srv.kill();

const text = (id) => responses.get(id)?.result?.content?.[0]?.text || '';
const checks = [
  ['initialize serverInfo', responses.get(1)?.result?.serverInfo?.name === 'ds-crit-mcp'],
  ['tools/list has 5 tools', (responses.get(2)?.result?.tools || []).length === 5],
  ['lint_node returns findings', /finding/i.test(text(3))],
  ['suggest_component -> ToggleButton', /ToggleButton/i.test(text(4))],
  ['explain_rule resolves id', /token\/unbound-fill/.test(text(5))],
  ['suggest "kebab overflow" -> Menu', /Menu/i.test(text(6))],
  ['suggest "icon only button" -> IconButton', /IconButton/i.test(text(7))],
  ['suggest "navigate to a url" -> Link', /Link/i.test(text(8))],
  ['drift_patterns logged the lint_node run', /crit runs/.test(text(9))],
];

let ok = true;
console.log('\nMCP server test\n');
for (const [label, pass] of checks) { console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}`); if (!pass) ok = false; }
console.log('\nsample lint_node result:\n' + text(3).split('\n').slice(0, 6).join('\n'));
rmSync(logDir, { recursive: true, force: true });
process.exit(ok ? 0 : 1);
