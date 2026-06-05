/**
 * ds-crit — findings log (the feedback loop).
 *
 * Captures AGGREGATE crit results so you can see the top drift patterns over
 * time and fix them at the source. Privacy by design: it records only finding
 * TYPES + COUNTS (e.g. detached-instance x1) plus a timestamp/profile and the
 * opaque Figma keys — never layer names, finding messages, design content, or
 * images.
 *
 * Local + best-effort: appends to ~/.ds-crit/findings.jsonl (override with
 * DS_CRIT_LOG_DIR). Opt out entirely with DS_CRIT_NO_LOG=1. Logging never
 * throws into a crit — a broken log must never break a review.
 */
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';

const LOG_DIR = process.env.DS_CRIT_LOG_DIR || resolve(homedir(), '.ds-crit');
export const LOG_FILE = resolve(LOG_DIR, 'findings.jsonl');

/** Append one aggregate entry for a crit run. Safe to call always. */
export function logFindings(findings, meta = {}) {
  if (process.env.DS_CRIT_NO_LOG) return;
  try {
    const checks = {};
    const severity = { error: 0, warn: 0, info: 0 };
    for (const f of findings) {
      checks[f.checkId] = (checks[f.checkId] || 0) + 1;
      if (f.severity in severity) severity[f.severity] += 1;
    }
    const entry = { ts: new Date().toISOString(), ...meta, total: findings.length, severity, checks };
    mkdirSync(LOG_DIR, { recursive: true });
    appendFileSync(LOG_FILE, JSON.stringify(entry) + '\n');
  } catch { /* best-effort: never break a crit over logging */ }
}

/** Roll up the log into top drift patterns over the last `days` (0 = all time). */
export function summarize(days = 30) {
  let raw;
  try { raw = readFileSync(LOG_FILE, 'utf8'); } catch { return { runs: 0, totalFindings: 0, severity: { error: 0, warn: 0, info: 0 }, byCheck: [], days }; }
  const cutoff = days ? Date.now() - days * 86400000 : 0;
  const entries = raw.split('\n').filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean)
    .filter((e) => !cutoff || new Date(e.ts).getTime() >= cutoff);

  const byCheck = {};
  const severity = { error: 0, warn: 0, info: 0 };
  let totalFindings = 0;
  for (const e of entries) {
    totalFindings += e.total || 0;
    for (const [k, v] of Object.entries(e.checks || {})) byCheck[k] = (byCheck[k] || 0) + v;
    for (const s of ['error', 'warn', 'info']) severity[s] += e.severity?.[s] || 0;
  }
  const ranked = Object.entries(byCheck).sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ id, n }));
  return { runs: entries.length, totalFindings, severity, byCheck: ranked, days };
}
