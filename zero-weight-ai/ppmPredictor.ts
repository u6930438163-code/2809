/**
 * Adaptive Weightless Sequence & Text Intelligence (Zero Neural Weights)
 * 1. Variable-Order PPM-style Markov Predictor (integer count tables, online learning)
 * 2. Compression-based Classifier via Normalized Compression Distance (NCD) using LZ77
 *    — zero floating-point weights, zero gradient descent, works in kilobytes of RAM.
 */

export interface PredictionCandidate {
  token: string;
  count: number;
  probability: number;
  order: number;
}

export interface ClassificationResult {
  label: string;
  confidence: number;
  distances: Array<{ label: string; ncd: number }>;
  compressedQueryBytes: number;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFC')
    .match(/[\p{L}\p{N}_]+|[.,!?;:()+\-*/=]/gu) ?? [];
}

/**
 * Compact LZ77 token-length estimator (pure JS, zero deps, deterministic).
 * Approximates Kolmogorov complexity C(x) for Normalized Compression Distance.
 */
export function lzCompressedSize(input: string): number {
  if (input.length === 0) return 0;
  const windowSize = 4096;
  const minMatch = 3;
  let pos = 0;
  let cost = 0;

  while (pos < input.length) {
    const start = Math.max(0, pos - windowSize);
    let bestLen = 0;
    const maxLen = Math.min(64, input.length - pos);

    if (maxLen >= minMatch) {
      const probe = input.slice(pos, pos + minMatch);
      let idx = input.indexOf(probe, start);
      while (idx !== -1 && idx < pos) {
        let matchLen = minMatch;
        while (matchLen < maxLen && input[idx + matchLen] === input[pos + matchLen]) {
          matchLen += 1;
        }
        if (matchLen > bestLen) bestLen = matchLen;
        if (bestLen === maxLen) break;
        idx = input.indexOf(probe, idx + 1);
      }
    }

    if (bestLen >= minMatch) {
      // Back-reference costs 2 bytes (distance + length)
      cost += 2;
      pos += bestLen;
    } else {
      // Literal symbol costs 1 byte
      cost += 1;
      pos += 1;
    }
  }

  return cost;
}

/**
 * Normalized Compression Distance:
 *   NCD(x, y) = (C(xy) - min(C(x), C(y))) / max(C(x), C(y))
 */
export function normalizedCompressionDistance(a: string, b: string): number {
  const x = a.toLowerCase().trim();
  const y = b.toLowerCase().trim();
  if (!x && !y) return 0;
  if (!x || !y) return 1;
  const cx = lzCompressedSize(x);
  const cy = lzCompressedSize(y);
  const cxy = lzCompressedSize(`${x}\n${y}`);
  const denom = Math.max(cx, cy);
  if (denom === 0) return 0;
  return Math.max(0, (cxy - Math.min(cx, cy)) / denom);
}

/**
 * Weightless online text classifier powered by LZ77 Normalized Compression Distance.
 */
export class NcdClassifier {
  private readonly corpora = new Map<string, string[]>();
  private readonly sizeCache = new Map<string, number>();

  train(label: string, example: string): void {
    const cleanLabel = label.trim();
    const cleanText = example.toLowerCase().trim();
    if (!cleanLabel || !cleanText) return;
    const list = this.corpora.get(cleanLabel);
    if (list) list.push(cleanText);
    else this.corpora.set(cleanLabel, [cleanText]);
    this.sizeCache.delete(cleanLabel);
  }

  get labelCount(): number {
    return this.corpora.size;
  }

  get exampleCount(): number {
    let total = 0;
    for (const list of this.corpora.values()) total += list.length;
    return total;
  }

  memoryEstimateBytes(): number {
    let bytes = 0;
    for (const [label, examples] of this.corpora.entries()) {
      bytes += label.length * 2;
      for (const ex of examples) bytes += ex.length * 2;
    }
    return bytes;
  }

  classify(query: string): ClassificationResult {
    const cleanQuery = query.toLowerCase().trim();
    const cq = lzCompressedSize(cleanQuery);
    const distances: Array<{ label: string; ncd: number }> = [];

    for (const [label, examples] of this.corpora.entries()) {
      const joined = examples.join('\n');
      let cl = this.sizeCache.get(label);
      if (cl === undefined) {
        cl = lzCompressedSize(joined);
        this.sizeCache.set(label, cl);
      }

      // Combine full-corpus NCD with closest-example NCD for high precision on short texts
      const cql = lzCompressedSize(`${joined}\n${cleanQuery}`);
      const corpusNcd = Math.max(0, (cql - Math.min(cq, cl)) / Math.max(1, Math.max(cq, cl)));

      let bestSampleNcd = corpusNcd;
      for (const ex of examples) {
        const d = normalizedCompressionDistance(cleanQuery, ex);
        if (d < bestSampleNcd) bestSampleNcd = d;
      }

      const ncd = Number((corpusNcd * 0.45 + bestSampleNcd * 0.55).toFixed(4));
      distances.push({ label, ncd });
    }

    distances.sort((a, b) => a.ncd - b.ncd);
    if (distances.length === 0) {
      return { label: 'unknown', confidence: 0, distances: [], compressedQueryBytes: cq };
    }

    const best = distances[0];
    const second = distances[1];
    const margin = second ? Math.max(0, second.ncd - best.ncd) : 1 - best.ncd;
    const confidence = Number(Math.min(0.99, Math.max(0.05, 0.5 + margin * 1.4 - best.ncd * 0.25)).toFixed(3));

    return {
      label: best.label,
      confidence,
      distances,
      compressedQueryBytes: cq,
    };
  }
}

/**
 * Variable-Order PPM (Prediction by Partial Matching) Sequence Predictor.
 * Uses only integer transition counts (0 neural weights, O(1) online updates).
 */
export class PpmPredictor {
  private readonly maxOrder: number;
  private readonly tables: Array<Map<string, Map<string, number>>>;
  private readonly unigrams = new Map<string, number>();
  private totalTokens = 0;

  constructor(maxOrder = 3) {
    this.maxOrder = Math.max(1, Math.min(6, Math.floor(maxOrder)));
    this.tables = Array.from({ length: this.maxOrder }, () => new Map());
  }

  learn(text: string): number {
    const tokens = tokenize(text);
    for (let i = 0; i < tokens.length; i += 1) {
      const next = tokens[i];
      this.unigrams.set(next, (this.unigrams.get(next) ?? 0) + 1);
      this.totalTokens += 1;

      for (let order = 1; order <= this.maxOrder; order += 1) {
        if (i < order) break;
        const ctx = tokens.slice(i - order, i).join('\u0001');
        const table = this.tables[order - 1];
        let counts = table.get(ctx);
        if (!counts) {
          counts = new Map();
          table.set(ctx, counts);
        }
        counts.set(next, (counts.get(next) ?? 0) + 1);
      }
    }
    return tokens.length;
  }

  predictNext(prompt: string, topK = 5): PredictionCandidate[] {
    const tokens = tokenize(prompt);
    for (let order = Math.min(this.maxOrder, tokens.length); order >= 1; order -= 1) {
      const ctx = tokens.slice(tokens.length - order).join('\u0001');
      const counts = this.tables[order - 1].get(ctx);
      if (counts && counts.size > 0) {
        let total = 0;
        for (const c of counts.values()) total += c;
        return Array.from(counts.entries())
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .slice(0, topK)
          .map(([token, count]) => ({
            token,
            count,
            probability: Number((count / total).toFixed(4)),
            order,
          }));
      }
    }

    if (this.totalTokens === 0) return [];
    return Array.from(this.unigrams.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, topK)
      .map(([token, count]) => ({
        token,
        count,
        probability: Number((count / this.totalTokens).toFixed(4)),
        order: 0,
      }));
  }

  generate(prompt: string, maxTokens = 12): string {
    const out = tokenize(prompt);
    for (let i = 0; i < maxTokens; i += 1) {
      const candidates = this.predictNext(out.join(' '), 1);
      if (candidates.length === 0) break;
      out.push(candidates[0].token);
    }
    return out.join(' ').replace(/\s+([.,!?;:])/g, '$1');
  }

  stats(): { contexts: number; vocabulary: number; totalTokens: number; maxOrder: number } {
    let contexts = 0;
    for (const table of this.tables) contexts += table.size;
    return {
      contexts,
      vocabulary: this.unigrams.size,
      totalTokens: this.totalTokens,
      maxOrder: this.maxOrder,
    };
  }
}
