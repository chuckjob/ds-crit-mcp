#!/usr/bin/env node
/**
 * ds-crit — MCP server (stdio transport, for local Claude Code / Cursor).
 * Zero-dependency. Tools + logic live in core.mjs (shared with the HTTP server).
 */
import { dispatch } from './core.mjs';

let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    let req;
    try { req = JSON.parse(line); } catch { continue; }
    dispatch(req)
      .then((res) => { if (res) process.stdout.write(JSON.stringify(res) + '\n'); })
      .catch((e) => process.stderr.write(`dispatch error: ${e?.message || e}\n`));
  }
});
process.stdin.resume();
process.stderr.write('ds-crit-mcp server ready (stdio)\n');
