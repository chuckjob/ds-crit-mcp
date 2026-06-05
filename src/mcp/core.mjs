/**
 * ds-crit — MCP core (transport-agnostic).
 *
 * Holds the tool list + handlers + the JSON-RPC dispatcher. Both transports
 * import this: src/mcp/server.mjs (stdio, for local Claude Code / Cursor) and
 * src/http/server.mjs (Streamable HTTP, for hosting). Zero dependencies.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { homedir } from 'node:os';
import { lintNode } from '../engine/lint.mjs';
import { adaptRestNode } from '../engine/adapter.mjs';
import { fetchNode } from './figma.mjs';
import { logFindings, summarize } from '../log.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const rulebook = JSON.parse(readFileSync(resolve(here, '../../rulebook.json'), 'utf8'));

export const SERVER_INFO = { name: 'ds-crit-mcp', version: '0.1.0' };

// Resolve a Figma personal access token: env first, then ~/.config/figma-token.
function resolveFigmaToken() {
  if (process.env.FIGMA_TOKEN) return process.env.FIGMA_TOKEN.trim();
  try { return readFileSync(resolve(homedir(), '.config/figma-token'), 'utf8').trim(); } catch { return null; }
}

const ICON = { error: '🔴', warn: '🟡', info: '💡' };

const PROFILE_EXCLUDE = {
  design: new Set(['token/off-scale-spacing', 'token/raw-typography']),
  all: new Set(),
};
function applyProfile(findings, profile) {
  const ex = PROFILE_EXCLUDE[profile] || PROFILE_EXCLUDE.design;
  return findings.filter((f) => !ex.has(f.checkId));
}

function formatFindings(findings) {
  if (!findings.length) return '✅ No findings.';
  const lines = findings.map((f) => {
    const cite = f.citation?.source ? `\n    ↳ ${f.citation.source}` : '';
    const link = f.link ? `\n    → ${f.link}` : '';
    return `${ICON[f.severity] || '•'} [${f.checkId}] ${f.message}${link}${cite}`;
  });
  return `${findings.length} finding(s):\n\n${lines.join('\n')}`;
}

export const TOOLS = [
  {
    name: 'lint_figma_node',
    description: 'Critique a Figma frame by file key + node id (from a Figma URL). Runs deterministic design-system checks (token binding, off-scale spacing/radius, detached instances, raw typography) plus advisory component-choice and workflow rules. Returns findings, each citing its rule.',
    inputSchema: {
      type: 'object',
      properties: {
        fileKey: { type: 'string', description: 'Figma file key (from the URL: figma.com/design/<fileKey>/...)' },
        nodeId: { type: 'string', description: 'Node id (from ?node-id=, e.g. 19626-56256)' },
        profile: { type: 'string', enum: ['design', 'all'], description: "Check set. 'design' (default) drops firehose checks (off-scale spacing, raw typography) for low-noise critique of a design frame; 'all' returns everything." },
      },
      required: ['fileKey', 'nodeId'],
    },
  },
  {
    name: 'lint_node',
    description: 'Critique a node tree already in hand (engine node shape: type, name, fills, strokes, boundVariables, children, etc.). Use when you already have node JSON.',
    inputSchema: {
      type: 'object',
      properties: {
        node: { type: 'object', description: 'A node tree in the crit engine shape.' },
        profile: { type: 'string', enum: ['design', 'all'], description: "Check set; 'design' (default) drops firehose checks, 'all' returns everything." },
      },
      required: ['node'],
    },
  },
  {
    name: 'suggest_component',
    description: 'Answer "which component for the job?" Returns matching component-choice guidance (e.g. Tabs vs ToggleButtonGroup, the Select family, Chip vs Badge).',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'What you are trying to build.' } },
      required: ['query'],
    },
  },
  {
    name: 'explain_rule',
    description: 'Explain a crit rule by id: what it checks and its rationale.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Rule/check id, e.g. token/unbound-fill or choice/tabs-vs-togglebutton.' } },
      required: ['id'],
    },
  },
  {
    name: 'drift_patterns',
    description: 'Show the top drift patterns from logged crit runs over the last N days (aggregate finding types + counts; no design content). Use to prioritize what to fix at the source.',
    inputSchema: {
      type: 'object',
      properties: { days: { type: 'number', description: 'Lookback window in days (default 30; 0 = all time).' } },
    },
  },
];

const handlers = {
  async lint_figma_node({ fileKey, nodeId, profile = 'design' }) {
    const token = resolveFigmaToken();
    if (!token) throw new Error('No Figma token found (set FIGMA_TOKEN env or ~/.config/figma-token), or use lint_node with node JSON.');
    const doc = await fetchNode(fileKey, nodeId, token);
    if (!doc) throw new Error(`No node found for ${fileKey}/${nodeId}.`);
    const findings = applyProfile(lintNode(adaptRestNode(doc), rulebook, { pageName: '' }), profile);
    logFindings(findings, { source: 'figma', profile, fileKey, nodeId });
    return formatFindings(findings);
  },
  async lint_node({ node, profile = 'design' }) {
    if (!node || typeof node !== 'object') throw new Error('node (object) is required.');
    const findings = applyProfile(lintNode(node, rulebook, { pageName: node._pageName || '' }), profile);
    logFindings(findings, { source: 'node', profile });
    return formatFindings(findings);
  },
  async drift_patterns({ days = 30 } = {}) {
    const s = summarize(days);
    if (!s.runs) return `No crit runs logged${days ? ` in the last ${days} days` : ''} yet.`;
    const top = s.byCheck.map((c) => `   • ${c.id} ×${c.n}`).join('\n');
    return `Top drift patterns (last ${s.days} days, ${s.runs} crit runs, ${s.totalFindings} findings):\n` +
      `severity — ${s.severity.error} critical, ${s.severity.warn} warn, ${s.severity.info} info\n\n${top}\n\n` +
      `Use this to prioritize: fix the components/docs behind the most-flagged checks, or add rules where the same mistake recurs.`;
  },
  async suggest_component({ query }) {
    const raw = String(query || '').toLowerCase();
    const tokens = [...new Set(raw.split(/[^a-z0-9]+/).filter((w) => w.length >= 3))];
    const catalog = rulebook.componentCatalog || [];
    const rules = rulebook.componentChoiceRules || [];
    const scoreEntry = (e) => {
      const name = e.name.toLowerCase();
      const use = e.use.toLowerCase();
      const aliases = e.aliases.map((a) => a.toLowerCase());
      let s = 0;
      for (const t of tokens) {
        if (aliases.some((a) => a === t || a.includes(t) || t.includes(a))) s += 3;
        if (name.includes(t)) s += 3;
        if (use.includes(t)) s += 1;
      }
      return s;
    };
    const ranked = catalog.map((e) => ({ e, s: scoreEntry(e) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
    const ruleHit = (r) => [r.smell, r.suspect, r.recommended, r.guidance].join(' ').toLowerCase();
    const choiceMatches = rules.filter((r) => tokens.some((t) => ruleHit(r).includes(t)));
    if (!ranked.length && !choiceMatches.length) {
      const menu = catalog.map((e) => `• ${e.name} — ${e.use}`).join('\n');
      return `No direct match for "${query}". Component menu (reason over these):\n\n${menu}`;
    }
    const top = ranked.slice(0, 5).map(({ e }) => `• ${e.name} — ${e.use}`);
    const out = [];
    if (top.length) out.push(`Best-fit components for "${query}":\n\n${top.join('\n')}`);
    if (choiceMatches.length) {
      const dis = choiceMatches.map((r) => `• ${r.recommended} (not ${r.suspect}) — ${r.guidance}\n    anti-pattern: ${r.antiPattern}`);
      out.push(`Disambiguation:\n\n${dis.join('\n\n')}`);
    }
    out.push('Pick from the above based on the use case; confirm against your design system before building.');
    return out.join('\n\n');
  },
  async explain_rule({ id }) {
    const all = [
      ...(rulebook.deterministicChecks || []),
      ...(rulebook.componentChoiceRules || []).map((r) => ({ id: r.id, title: r.suspect + ' -> ' + r.recommended, rule: r.guidance, citation: r.citation })),
      ...(rulebook.workflowRules || []).map((r) => ({ id: r.id, title: r.title, rule: r.message, citation: r.citation })),
    ];
    const r = all.find((x) => x.id === id);
    if (!r) throw new Error(`No rule with id "${id}". Try lint_node first to see ids.`);
    return `${r.id}${r.title ? ` — ${r.title}` : ''}\n\n${r.rule || ''}${r.citation?.source ? `\n\nSource: ${r.citation.source}` : ''}`;
  },
};

/**
 * Dispatch one JSON-RPC message. Returns a response object, or null for
 * notifications (no reply). Transport-agnostic — stdio and HTTP both use this.
 */
export async function dispatch(req) {
  const { id, method, params } = req || {};
  if (method === 'initialize') {
    return { jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: SERVER_INFO } };
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null;
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  if (method === 'tools/call') {
    const { name, arguments: args } = params || {};
    const h = handlers[name];
    if (!h) return { jsonrpc: '2.0', id, error: { code: -32601, message: `unknown tool ${name}` } };
    try {
      const text = await h(args || {});
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } };
    } catch (e) {
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true } };
    }
  }
  if (id !== undefined) return { jsonrpc: '2.0', id, error: { code: -32601, message: `unknown method ${method}` } };
  return null;
}
