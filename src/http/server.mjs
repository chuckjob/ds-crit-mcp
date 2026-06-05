#!/usr/bin/env node
/**
 * ds-crit — MCP server (Streamable HTTP transport, for hosting).
 *
 * Exposes the same tools as the stdio server over a single MCP endpoint, plus a
 * /health probe. Zero dependencies. Useful if you want to host the crit server
 * once and connect multiple clients to it instead of running it locally.
 *
 * Endpoints:
 *   POST /mcp     JSON-RPC message (or batch) -> JSON-RPC response(s)
 *   GET  /mcp     405 (no server-initiated SSE stream; stateless request/response)
 *   GET  /health  liveness/readiness probe
 *
 * Env: PORT (default 8080), FIGMA_TOKEN (for lint_figma_node).
 */
import http from 'node:http';
import { dispatch, SERVER_INFO } from '../mcp/core.mjs';

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';

const json = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
};

const server = http.createServer(async (req, res) => {
  const path = (req.url || '').split('?')[0];

  if (req.method === 'GET' && path === '/health') {
    return json(res, 200, { status: 'OK', service: SERVER_INFO.name, version: SERVER_INFO.version });
  }

  if (path === '/mcp' || path === '/') {
    if (req.method === 'GET') {
      // GET / doubles as a health response so any default probe passes; GET /mcp has no SSE stream.
      if (path === '/') return json(res, 200, { status: 'OK', service: SERVER_INFO.name, version: SERVER_INFO.version });
      res.writeHead(405).end(); return;
    }
    if (req.method === 'DELETE') { res.writeHead(200).end(); return; }  // stateless: nothing to tear down
    if (req.method === 'POST') {
      let body = '';
      try { for await (const chunk of req) body += chunk; } catch { res.writeHead(400).end(); return; }
      let msg;
      try { msg = JSON.parse(body); } catch { return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
      const batch = Array.isArray(msg);
      const messages = batch ? msg : [msg];
      const responses = [];
      for (const m of messages) {
        try {
          const r = await dispatch(m);
          if (r) responses.push(r);
        } catch (e) {
          if (m && m.id !== undefined) responses.push({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: `Internal error: ${e?.message || e}` } });
        }
      }
      if (!responses.length) { res.writeHead(202).end(); return; }      // only notifications -> Accepted
      return json(res, 200, batch ? responses : responses[0]);
    }
    res.writeHead(405).end();
    return;
  }

  res.writeHead(404).end();
});

server.listen(PORT, HOST, () => {
  process.stderr.write(`ds-crit-mcp (streamable-http) listening on ${HOST}:${PORT} (POST /mcp, GET /health)\n`);
});
