export type SphereVerdict = 'UNKNOWN' | 'PASS' | 'FAIL';
export interface SphereCriterion { id: string; description: string; }
export interface SphereEvidence { verdict: SphereVerdict; reference: string; }
export class SphereExpansion {
  private scope = new Map<string, SphereCriterion>();
  private evidence = new Map<string, SphereEvidence>();
  private version = 1;
  private closed = false;
  private history: { version: number; criteria: SphereCriterion[]; evidence: [string, SphereEvidence][] }[] = [];
  constructor(criteria: SphereCriterion[]) { this.add(criteria); }
  private add(criteria: SphereCriterion[]) {
    const ids = new Set(this.scope.keys());
    for (const c of criteria) {
      if (!c.id.trim() || !c.description.trim() || ids.has(c.id)) throw new Error('Invalid or duplicate criterion');
      ids.add(c.id);
    }
    for (const c of criteria) this.scope.set(c.id, {...c});
  }
  record(id: string, evidence: SphereEvidence) {
    if (this.closed || !this.scope.has(id)) throw new Error('Scope closed or unknown criterion');
    if (!['UNKNOWN','PASS','FAIL'].includes(evidence.verdict) || !evidence.reference.trim()) throw new Error('Evidence required');
    this.evidence.set(id, {...evidence});
  }
  status() {
    const total = this.scope.size;
    const passed = [...this.evidence.values()].filter(e => e.verdict === 'PASS').length;
    const failed = [...this.evidence.values()].filter(e => e.verdict === 'FAIL').length;
    return { version: this.version, total, passed, failed, unknown: total-passed-failed,
      percent: total ? Math.floor(passed / total * 100) : null, closed: this.closed };
  }
  close() {
    if (this.status().percent !== 100) throw new Error('All criteria must pass');
    this.closed = true;
  }
  expand(query: string, additions: SphereCriterion[]) {
    if (!this.closed || !query.trim() || !additions.length) throw new Error('Closed scope and new criteria required');
    const snapshot = { version: this.version, criteria: [...this.scope.values()].map(c=>({...c})),
      evidence: [...this.evidence.entries()].map(([id,e]): [string,SphereEvidence] => [id,{...e}]) };
    this.add(additions);
    this.history.push(snapshot);
    this.version++;
    this.closed = false;
    // Revalidate inherited criteria after expansion to detect regressions.
    this.evidence.clear();
    return this.status();
  }
  rollback() {
    const previous = this.history.pop();
    if (!previous) throw new Error('No closed scope to restore');
    this.scope = new Map(previous.criteria.map(c=>[c.id,c]));
    this.evidence = new Map(previous.evidence);
    this.version = previous.version;
    this.closed = true;
    return this.status();
  }
}
