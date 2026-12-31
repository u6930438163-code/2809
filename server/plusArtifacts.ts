import { randomUUID } from 'node:crypto';
import type { PlusDocument } from './plusDocuments';

// Ephemeral download cache for SI-generated artifacts; not a persistent data store.
const MAX_ARTIFACTS=16;
const TTL_MS=30*60_000;
type Entry={id:string;doc:PlusDocument;createdAt:number};
const cache=new Map<string,Entry>();
function prune(){const now=Date.now();for(const [id,entry] of cache)if(now-entry.createdAt>=TTL_MS)cache.delete(id);}
function metadata(entry:Entry){return {id:entry.id,filename:entry.doc.filename,format:entry.doc.format,sha256:entry.doc.sha256,bytes:entry.doc.bytes.length,createdAt:new Date(entry.createdAt).toISOString()};}
export function cachePlusArtifact(doc:PlusDocument) {
  prune();if(cache.size>=MAX_ARTIFACTS)throw Error('ARTIFACT_CACHE_FULL');
  const id=randomUUID();const entry={id,doc,createdAt:Date.now()};cache.set(id,entry);return metadata(entry);
}
export function listPlusArtifacts(){prune();return [...cache.values()].reverse().map(metadata);}
export function readPlusArtifact(id:string){prune();return cache.get(id)?.doc??null;}
