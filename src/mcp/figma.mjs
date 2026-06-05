/**
 * Minimal Figma REST fetch for a single node subtree, for the lint_figma_node
 * tool. A node id copied from a Figma URL (e.g. 19626-56256) is normalized to
 * the API's colon form (19626:56256).
 */
export async function fetchNode(fileKey, nodeId, token) {
  const id = String(nodeId).replaceAll('-', ':');
  const url = `https://api.figma.com/v1/files/${fileKey}/nodes?ids=${encodeURIComponent(id)}&depth=8`;
  const res = await fetch(url, { headers: { 'X-Figma-Token': token } });
  if (!res.ok) throw new Error(`Figma API ${res.status} for ${fileKey}/${id}`);
  const json = await res.json();
  return json.nodes?.[id]?.document ?? null;
}
