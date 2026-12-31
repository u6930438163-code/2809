// The private connector and the new deployment have independent credential scopes.
export const PREVIEW_EDGE = 'https://ship-2809-edge.bastilla-u6930438163.workers.dev';
export const SYSTEM_2810_EDGE = 'https://system-2810.bastilla-u6930438163.workers.dev';

// Never infer the private relay from the generic hosting/inference Worker URL.
// A malformed explicit destination must fail closed, not send a bearer to another Worker.
export function resolvePreviewEdgeUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.PREVIEW_RELAY_EDGE_URL?.trim() || PREVIEW_EDGE;
  const normalized = raw.replace(/\/+$/, '');
  return normalized === PREVIEW_EDGE || normalized === SYSTEM_2810_EDGE ? normalized : '';
}
