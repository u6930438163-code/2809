/**
 * Bastilla Zero-Weight AI (BZW-AI) — Unified Orchestrator
 * Combines 5 deterministic / information-theoretic engines with:
 *   - 0 neural network weights
 *   - 0 GPU requirements
 *   - 0 external dependencies
 *   - Sub-millisecond CPU latency & kilobyte memory footprint
 */

import { planActions, type ActionDef, type PlanResult } from './astarPlanner.ts';
import { solveSatFormula, type SatResult } from './dpllSat.ts';
import {
  formatProofTree,
  proveGoal,
  runForwardChaining,
  type HornRule,
  type InferenceResult,
} from './hornReasoner.ts';
import { NcdClassifier, PpmPredictor, type ClassificationResult, type PredictionCandidate } from './ppmPredictor.ts';
import { analyzeMathExpression } from './symbolicMath.ts';

export const BZW_AI_METADATA = {
  id: 'bastilla-zero-weight-ai',
  name: 'BZW-AI · Bastilla Zero-Weight Core',
  version: '1.0.0',
  weightsCount: 0,
  requiresGpu: false,
  externalDependencies: 0,
  engines: [
    'Horn-Clause Logic Engine (Forward/Backward + Proof Trees)',
    'DPLL SAT Solver (Unit Prop + Pure Literal + Verifier)',
    'Optimal A* STRIPS Planner (Admissible Heuristic)',
    'Exact Symbolic Algebra (BigInt Rational + d/dx)',
    'Weightless NCD Classifier & PPM Sequence Predictor',
  ],
} as const;

export interface TimedOutput<T> {
  result: T;
  latencyMs: number;
  latencyUs: number;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function timeIt<T>(fn: () => T): TimedOutput<T> {
  const start = nowMs();
  const result = fn();
  const latencyMs = Math.max(0, nowMs() - start);
  return {
    result,
    latencyMs: Number(latencyMs.toFixed(4)),
    latencyUs: Number((latencyMs * 1000).toFixed(1)),
  };
}

export class BastillaZeroWeightAI {
  readonly classifier = new NcdClassifier();
  readonly predictor = new PpmPredictor(3);

  infer(facts: readonly string[], rules: readonly HornRule[]): TimedOutput<InferenceResult> {
    return timeIt(() => runForwardChaining(facts, rules));
  }

  prove(goal: string, facts: readonly string[], rules: readonly HornRule[]) {
    return timeIt(() => {
      const res = proveGoal(goal, facts, rules);
      return {
        ...res,
        formattedProof: res.proof ? formatProofTree(res.proof) : 'Brak dowodu dla zadanego celu.',
      };
    });
  }

  solveSat(formula: string): TimedOutput<SatResult> {
    return timeIt(() => solveSatFormula(formula));
  }

  plan(initialFacts: readonly string[], goalFacts: readonly string[], actions: readonly ActionDef[]): TimedOutput<PlanResult> {
    return timeIt(() => planActions(initialFacts, goalFacts, actions));
  }

  math(expression: string, variable = 'x', evaluateAt?: number) {
    return timeIt(() => analyzeMathExpression(expression, variable, evaluateAt));
  }

  trainText(label: string, sample: string): void {
    this.classifier.train(label, sample);
    this.predictor.learn(sample);
  }

  classify(text: string): TimedOutput<ClassificationResult> {
    return timeIt(() => this.classifier.classify(text));
  }

  predictNext(prompt: string, topK = 5): TimedOutput<PredictionCandidate[]> {
    return timeIt(() => this.predictor.predictNext(prompt, topK));
  }

  footprint() {
    return {
      weightsCount: 0,
      classifierBytes: this.classifier.memoryEstimateBytes(),
      classifierExamples: this.classifier.exampleCount,
      classifierLabels: this.classifier.labelCount,
      predictor: this.predictor.stats(),
    };
  }
}

export function createDefaultBastillaAI(): BastillaZeroWeightAI {
  const ai = new BastillaZeroWeightAI();

  const samples: Array<[string, string]> = [
    ['diagnostyka', 'sprawdź stan ram cpu dysk oraz połączenie serwera'],
    ['diagnostyka', 'uruchom diagnostykę zdrowia systemu i sprawdź błędy w logach'],
    ['diagnostyka', 'monitoruj pamięć opóźnienia sieci oraz dostępność api'],
    ['bezpieczeństwo', 'audyt uprawnień blokada nieautoryzowanego dostępu i weryfikacja tokenów'],
    ['bezpieczeństwo', 'sprawdź reguły firewall szyfrowanie sesji oraz ochronę przed atakiem'],
    ['bezpieczeństwo', 'zabezpiecz klucze i zweryfikuj integralność podpisu'],
    ['planowanie', 'zaplanuj optymalną trasę wykonaj krok pierwszy potem wdróż aktualizację'],
    ['planowanie', 'ułóż harmonogram zadań z zależnościami i znajdź najkrótszy plan'],
    ['planowanie', 'oblicz optymalną kolejność operacji aby osiągnąć cel przy niskim koszcie'],
    ['matematyka', 'oblicz dokładną pochodną wielomianu uprość ułamek i rozwiąż równanie'],
    ['matematyka', 'wykonaj algebrę symboliczną bez błędów zaokrągleń arytmetycznych'],
    ['matematyka', 'policz wyrażenie rational big int oraz potęgę zmiennej x'],
  ];

  for (const [label, sample] of samples) {
    ai.trainText(label, sample);
  }

  return ai;
}

export * from './astarPlanner.ts';
export * from './dpllSat.ts';
export * from './hornReasoner.ts';
export * from './ppmPredictor.ts';
export * from './symbolicMath.ts';
