#!/usr/bin/env node
/**
 * ds-crit — drift-pattern report (CLI).
 * Rolls up the local findings log into the most-flagged checks.
 * Usage: node scripts/report.mjs [days]   (default 30; 0 = all time)
 */
import { summarize, LOG_FILE } from '../src/log.mjs';

const days = Number(process.argv[2] ?? 30);
const s = summarize(days);

console.log(`\nds-crit — drift patterns (last ${s.days} days)`);
console.log(`log: ${LOG_FILE}`);
console.log(`runs: ${s.runs}   findings: ${s.totalFindings}   (${s.severity.error} critical, ${s.severity.warn} warn, ${s.severity.info} info)\n`);

if (!s.runs) { console.log('No crit runs logged yet. Run some crits, then check back.'); process.exit(0); }
for (const c of s.byCheck) console.log(`  ${String(c.n).padStart(4)}  ${c.id}`);
console.log('');
