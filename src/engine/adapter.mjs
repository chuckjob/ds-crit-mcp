/**
 * Figma REST node doc -> crit engine node shape.
 *
 * REST is already close to the engine shape: fills carry color {r,g,b},
 * boundVariables.fills[i] aligns with fills[i], strokes/children/cornerRadius/
 * paddings all match. Normalize: text style ref, invisible paints, dashed
 * strokes, instance ref.
 */
const PAINT_OK = (p) => p && p.visible !== false;

export function adaptRestNode(n) {
  const o = { id: n.id, name: n.name, type: n.type };

  if (Array.isArray(n.fills)) {
    const f = n.fills.filter(PAINT_OK);
    if (f.length) o.fills = f;
  }
  if (Array.isArray(n.strokes)) {
    const s = n.strokes.filter(PAINT_OK);
    if (s.length) o.strokes = s;
  }
  const dashes = n.strokeDashes || n.dashPattern;
  if (Array.isArray(dashes) && dashes.length) o.strokeDashes = dashes;

  if (n.boundVariables) o.boundVariables = n.boundVariables;

  if (n.type === 'TEXT') {
    o.textStyleId = (n.styles && n.styles.text) ? n.styles.text : '';
    if (n.style && typeof n.style.fontSize === 'number') o.fontSize = n.style.fontSize;
  }

  if (typeof n.cornerRadius === 'number') o.cornerRadius = n.cornerRadius;
  for (const p of ['paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom', 'itemSpacing']) {
    if (typeof n[p] === 'number') o[p] = n[p];
  }

  if (n.type === 'INSTANCE' && n.componentId) {
    o.mainComponent = { key: n.componentId, name: n.name };
  }

  if (Array.isArray(n.children) && n.children.length) {
    o.children = n.children.map(adaptRestNode);
  }
  return o;
}
