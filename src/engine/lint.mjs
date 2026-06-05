/**
 * ds-crit — lint engine (deterministic tier).
 *
 * Pure function: lintNode(node, rulebook, ctx) -> Finding[]. No Figma, no MCP,
 * no I/O. Callers pass a node tree shaped like the Figma scene graph, which
 * keeps it unit-testable against fixtures.
 *
 * Node shape (subset of Figma SceneNode we rely on):
 *   { id, name, type, fills?, strokes?, strokeDashes?, boundVariables?,
 *     textStyleId?, fontSize?, cornerRadius?,
 *     paddingLeft?, paddingRight?, paddingTop?, paddingBottom?, itemSpacing?,
 *     mainComponent?: { key, name }, children?: Node[] }
 */

// Default numeric scales (px). Off-scale values are flagged. Tune these to your
// design system's spacing and radius scales.
const SPACING_PX = new Set([0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96, 128, 160]);
const RADIUS_PX = new Set([0, 2, 4, 6, 8, 10, 12, 16, 20, 24, 9999]);

const toHex = (c) => {
  if (!c) return null;
  const h = (n) => Math.round(n * 255).toString(16).padStart(2, '0');
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`.toLowerCase();
};

const nearest = (val, set) =>
  [...set].reduce((best, n) => (Math.abs(n - val) < Math.abs(best - val) ? n : best));

/** Build the active guard predicates once per run. */
function buildGuards(rulebook) {
  return (rulebook.guards || []).map((g) => {
    const colors = (g.match.colors || []).map((c) => c.toLowerCase());
    const names = g.match.names || [];
    const checks = g.checks ? new Set(g.checks) : null; // null = exempts all
    const exempts = (checkId) => !checks || checks.has(checkId);
    let test;
    switch (g.match.kind) {
      case 'fillColor':
        test = (node) => (node.fills || []).some((f) => f.type === 'SOLID' && colors.includes(toHex(f.color)));
        break;
      case 'strokeDashed':
        test = (node) => (node.strokeDashes?.length > 0) && (node.strokes || []).some((s) => s.type === 'SOLID' && colors.includes(toHex(s.color)));
        break;
      case 'pageName':
        test = (node, ctx) => names.includes(ctx.pageName);
        break;
      case 'nodeNameRegex': {
        const re = new RegExp(g.match.pattern);
        test = (node) => re.test(node.name || '');
        break;
      }
      default:
        test = () => false;
    }
    return { id: g.id, reason: g.reason, exempts, test };
  });
}

export function lintNode(root, rulebook, ctx = {}) {
  const guards = buildGuards(rulebook);
  const tokenSet = new Set(rulebook.validTokenRefs || []);
  const registry = new Set((rulebook.componentRegistry || []).map((c) => c.key));
  const registryNames = new Map((rulebook.componentRegistry || []).map((c) => [c.name.toLowerCase(), c.name]));
  const findings = [];

  const guarded = (node, checkId) =>
    guards.some((g) => g.exempts(checkId) && g.test(node, ctx));

  const push = (checkId, node, message, extra = {}) => {
    const rule = (rulebook.deterministicChecks || []).find((c) => c.id === checkId);
    findings.push({
      checkId,
      severity: rule?.severity || 'warn',
      audience: rule?.audience || 'both',
      fixability: rule?.fixability || 'advisory',
      nodeId: node.id,
      nodeName: node.name,
      message,
      citation: rule?.citation,
      ...extra,
    });
  };

  const visit = (node) => {
    // token/unbound-fill — skip SECTION own-paints (sections are canvas
    // organizers, not shipped UI; their bg/stroke is chrome, not product drift).
    if (node.type !== 'SECTION' && !guarded(node, 'token/unbound-fill')) {
      (node.fills || []).forEach((f, i) => {
        if (f.type === 'SOLID' && !node.boundVariables?.fills?.[i]) {
          const hex = toHex(f.color);
          const match = [...tokenSet].length && nearestTokenHint(hex);
          push('token/unbound-fill', node, `Fill ${hex} on "${node.name}" is a raw value${match ? ` (did you mean ${match}?)` : ''}.`, { hex });
        }
      });
    }
    // token/unbound-stroke — skip SECTION own-paints (see unbound-fill above).
    if (node.type !== 'SECTION' && !guarded(node, 'token/unbound-stroke')) {
      (node.strokes || []).forEach((s, i) => {
        if (s.type === 'SOLID' && !node.boundVariables?.strokes?.[i]) {
          push('token/unbound-stroke', node, `Stroke ${toHex(s.color)} on "${node.name}" is unbound.`, { hex: toHex(s.color) });
        }
      });
    }
    // token/raw-typography
    if (node.type === 'TEXT' && !guarded(node, 'token/raw-typography')) {
      if (!node.textStyleId) {
        push('token/raw-typography', node, `"${node.name}" uses raw type (${node.fontSize ?? '?'}px); apply a published text style.`);
      }
    }
    // token/off-scale-spacing
    if (!guarded(node, 'token/off-scale-spacing')) {
      for (const prop of ['paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom', 'itemSpacing']) {
        const v = node[prop];
        if (typeof v === 'number' && !SPACING_PX.has(v)) {
          push('token/off-scale-spacing', node, `${prop} ${v}px on "${node.name}" is off-scale; nearest is ${nearest(v, SPACING_PX)}px.`);
        }
      }
    }
    // token/off-scale-radius — skip intentional pill/circle radii (>=100px is
    // fully rounded by intent, not off-scale drift; e.g. nav pills, avatars).
    if (typeof node.cornerRadius === 'number' && node.cornerRadius < 100 && !RADIUS_PX.has(node.cornerRadius) && !guarded(node, 'token/off-scale-radius')) {
      push('token/off-scale-radius', node, `Radius ${node.cornerRadius}px on "${node.name}" is off-scale; nearest is ${nearest(node.cornerRadius, RADIUS_PX)}px.`);
    }
    // identity/non-library-component
    // Real instances often resolve to a VARIANT key whose parent SET is the
    // registered key, so match key OR setKey. Only emit when the registry is
    // known to be complete — a partial registry would flag legit instances.
    if (node.type === 'INSTANCE' && node.mainComponent) {
      const mc = node.mainComponent;
      const known = registry.has(mc.key) || (mc.setKey && registry.has(mc.setKey));
      if (!known && rulebook.registryComplete) {
        push('identity/non-library-component', node, `"${node.name}" is an instance of ${mc.setName || mc.name}, not in the component library.`);
      }
    }
    // identity/detached-instance (heuristic: frame/group named like a registry component)
    if ((node.type === 'FRAME' || node.type === 'GROUP') && registryNames.has((node.name || '').toLowerCase())) {
      push('identity/detached-instance', node, `"${node.name}" looks like ${registryNames.get(node.name.toLowerCase())} but is a ${node.type}, not an instance.`);
    }

    // Do NOT descend into INSTANCE internals — sub-instance layers are the
    // component author's concern and are unfixable from the consuming frame.
    if (node.type !== 'INSTANCE') (node.children || []).forEach(visit);
  };

  // Placeholder for a hex->token nearest-match hint. Supply a resolved hex map
  // and implement this to surface "did you mean <token>?" suggestions.
  function nearestTokenHint() { return null; }

  visit(root);

  // Workflow rules: page-level, context-triggered, fire once. Matched against
  // the page name supplied in ctx. (None ship by default; add your own.)
  const pageName = ctx.pageName || root.name || '';
  for (const w of rulebook.workflowRules || []) {
    if (w.trigger?.kind === 'pageNameRegex' && new RegExp(w.trigger.pattern, 'i').test(pageName)) {
      findings.push({
        checkId: w.id,
        severity: w.severity || 'info',
        audience: w.audience || 'designer',
        fixability: 'advisory',
        nodeId: root.id,
        nodeName: pageName,
        message: w.message,
        link: w.link,
        citation: w.citation,
      });
    }
  }

  return findings;
}
