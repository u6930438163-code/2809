# BZW-AI — Bastilla Zero-Weight AI (v1.0.0)

Samodzielny, wielomodulowy silnik sztucznej inteligencji **bez wag sieci neuronowej** (`weightsCount = 0`), bez GPU i bez zewnętrznych zależności. Działa identycznie w **Node.js (CLI)** oraz w **przeglądarce** (zakładka **Misja Subagenta → Silnik Bez Wag**).

## Uczciwa ocena naukowa

Żaden system bez wag nie zastąpi dziś wielomiliardowych modeli LLM w otwartej rozmowie, pisaniu prozy czy rozpoznawaniu obrazów ze zdjęć. **Przewyższa jednak modele LLM** w zadaniach, w których liczą się:
- **0% halucynacji** i matematycznie weryfikowalny wynik,
- **pełna wyjaśnialność** (drzewo dowodu, model SAT, optymalny plan A\*),
- **kilobajty RAM i mikrosekundy CPU** (brak GPU, brak pobierania gigabajtów wag),
- **natychmiastowe uczenie online** z jednego przykładu bez backpropagation.

## Architektura (5 niezależnych silników)

| Moduł | Algorytm | Zastosowanie |
|---|---|---|
| `hornReasoner.ts` | Forward / Backward Chaining (klauzule Horna) | Dedukcja logiczna, drzewa dowodów, wykrywanie sprzeczności |
| `dpllSat.ts` | Exact DPLL SAT Solver (unit prop + pure literal) | Ograniczenia, harmonogramy, polityki bezpieczeństwa, weryfikacja modelu |
| `astarPlanner.ts` | Optymalny planner A\* STRIPS (min-heap, dopuszczalna heurystyka) | Najkrótsze / najtańsze sekwencje działań |
| `symbolicMath.ts` | Algebra symboliczna na ułamkach `BigInt` (`p/q`) | Dokładne uproszczenia (`0.1 + 0.2 = 3/10`), pochodne `d/dx`, brak błędów float |
| `ppmPredictor.ts` | Klasyfikator LZ77 **NCD** + predyktor **PPM** (zliczenia całkowite) | Klasyfikacja intencji i przewidywanie kolejnego tokenu online |
| `engine.ts` | Orkiestrator `BastillaZeroWeightAI` | Jednolite API + pomiar czasu (µs/ms) i śladu pamięci |

## Uruchomienie

```bash
# Testy jednostkowe (node:test)
node --import tsx --test zero-weight-ai/engine.test.ts

# Pełne demo wszystkich 5 silników
npm run bzw -- demo

# Benchmark RAM i CPU (1000 iteracji na każdy silnik)
npm run bzw -- benchmark

# Pojedyncze polecenia
npm run bzw -- math "3x^3 - 2x^2 + (1/2)x + 7" 2
npm run bzw -- sat "(A | B) & (!A | C) & (!B | !C)"
npm run bzw -- classify "sprawdź bezpieczeństwo tokenów i firewall"
```

## Interfejs w aplikacji

Otwórz **Misja Subagenta → Silnik Bez Wag (BZW-AI)**, aby na żywo testować wszystkie 5 silników bezpośrednio w przeglądarce wraz z czasem wykonania w mikrosekundach.
