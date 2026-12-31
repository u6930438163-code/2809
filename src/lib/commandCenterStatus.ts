export interface RelayObservation { online: boolean; configured: boolean; lastHeartbeatAt: string | null; lastErrorCode: string | null }
export function parseRelayObservation(value: unknown, now = Date.now()): RelayObservation | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  if (typeof r.agentOnline !== 'boolean' || typeof r.configured !== 'boolean') return null;
  const date = typeof r.lastHeartbeatAt === 'string' && Number.isFinite(Date.parse(r.lastHeartbeatAt)) ? r.lastHeartbeatAt : typeof r.lastSuccessAt === 'string' && Number.isFinite(Date.parse(r.lastSuccessAt)) ? r.lastSuccessAt : null;
  const recent = date !== null && now >= Date.parse(date) && now - Date.parse(date) < 60_000;
  return { online: r.agentOnline && r.configured && r.enabled === true && r.running === true && recent, configured: r.configured, lastHeartbeatAt: date, lastErrorCode: typeof r.lastErrorCode === 'string' && /^[A-Z0-9_]{1,64}$/.test(r.lastErrorCode) ? r.lastErrorCode : null };
}
export function isLocalWallpaperHeader(mime: string, head: Uint8Array): boolean {
  if(mime==='image/png')return head.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>head[i]===v);
  if(mime==='image/jpeg')return head.length>=3&&head[0]===255&&head[1]===216&&head[2]===255;
  if(mime==='image/webp')return head.length>=12&&String.fromCharCode(...head.slice(0,4))==='RIFF'&&String.fromCharCode(...head.slice(8,12))==='WEBP';
  return false;
}
