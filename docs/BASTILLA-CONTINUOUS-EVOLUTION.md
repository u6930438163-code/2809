# Bastilla Continuous Evolution Engine (CEE)

Status: lokalny, ograniczony silnik eksperymentów inżynierskich; **tylko propozycje do przeglądu**, nie samomodyfikująca się SI. Nie wdraża kodu i nie daje agentowi nowych uprawnień. Nie wywołuje Gemini, OpenAI, Cloudflare Workers AI, GitHub ani innego zewnętrznego API; nie zużywa płatnych limitów API.

## Uruchomienie lokalne

Z istniejącego środowiska Node.js 24 i zależności projektu:

```sh
node --import tsx continuous-evolution/cli.ts ars360-step-zero
node --import tsx continuous-evolution/cli.ts asdns-step-zero
node --import tsx continuous-evolution/cli.ts --status
node --import tsx --test continuous-evolution/evolution.test.ts
```

Domyślna baza dowodów: `$BASTILLA_DATA_DIR/continuous-evolution/evolution.sqlite` (`data/continuous-evolution/` w razie braku skonfigurowanego katalogu danych). Katalog danych powinien być prywatny, trwały, niewłączany do automatycznej synchronizacji GitHub. Nie umieszczaj ścieżki bazy ani kluczy w parametrach MCP lub żądaniach operatora.

## Interfejs backendu

`runEvolutionCycle(plan, options)` dopuszcza wyłącznie cztery pola planu:

| Pole | Dozwolone wartości / limit |
|---|---|
| `experiment` | `ars360-step-zero` lub `asdns-step-zero` |
| `samples` | całkowite 5–9 (domyślnie 7) |
| `size` | całkowite 64–4096 (domyślnie 1024) |
| `iterations` | całkowite 1–5 (domyślnie 3) |

`options.stateDirectory` jest konfiguracją zaufanego hosta, nie polem żądania. `getEvolutionStatus(options)` pokazuje stan budżetu, integralność łańcucha oraz ostatni utrwalony raport. `createEvolutionSupervisor({enabled:true, intervalMs:1800000})` może wykonywać naprzemiennie obie pozycje rejestru. Domyślnie nie uruchamia się automatycznie; wymagany jest świadomy opt-in w konfiguracji backendu. `stop()` zatrzymuje harmonogram nowych cykli; rozpoczęte obliczenie kończy się lub podlega limitowi czasu i zapisuje dowód. Interfejs powinien pozostać dostępny tylko dla uwierzytelnionego operatora. Nie wystawiać publicznego endpointu ani narzędzia ze ścieżkami systemowymi.

## Rzeczywiste eksperymenty i ograniczenia dowodu

1. ARS-360: bazą jest istniejąca funkcja `runStepZeroElimination`. Kandydat łączy przebieg budowania identyfikatorów i listy zachowanych elementów. Dane obejmują puste i mieszane przypadki, wszystkie elementy prunowane, wszystkie zachowane, brak flagi `zeroImpact` i zależności. Nie dotyka kodu produkcyjnego.
2. ASDNS: bazą jest istniejący `StepZeroFilter`. Kandydat ponownie wykorzystuje SHA-256 dla identycznych kanonicznych wejść. Porównanie sprawdza duplikaty w oknie czasowym i po jego wygaśnięciu, puste polecenia, identyfikatory idempotencji i zależności. Nie usuwa kryptograficznego haszowania ani zapisów stanu. Pole `estimatedTokensSaved` jest porównywane wyłącznie jako część wyniku semantycznego, nie jest dowodem oszczędności tokenów. Tu nie wywołano żadnego modelu.

Oba zestawy wejść są **syntetycznymi, deterministycznymi danymi testowymi**, a czasy są rzeczywistymi pomiarami `process.hrtime.bigint()` na aktualnym hoście. Każdy cykl porównuje dokładne kanoniczne wyjścia, SHA-256 zbioru wejściowego i wyjść, po rozgrzewce wykonuje sparowane próbki z naprzemienną kolejnością i liczy medianę, MAD oraz liczbę wygranych par. Poprawa wydajności może zakwalifikować zmianę jedynie wtedy, gdy wszystkie sprawdzone przypadki są dokładnie identyczne, mediany mają wystarczającą rozdzielczość i akceptowalny rozrzut, zysk wynosi co najmniej 10% oraz kandydat wygrywa w co najmniej 80% par. Wynik nie dowodzi ogólnej poprawności programu, wydajności produkcyjnej, wzrostu inteligencji ani żadnego przełomu naukowego.

Stany: `PROPOSAL_READY` (propozycja do niezależnego review), `NO_PROVEN_GAIN` (nie ma dostatecznego dowodu poprawy lub pomiary zbyt szumne), `REJECTED_REGRESSION` (wyjścia różne), `BLOCKED` (brak prawidłowych pomiarów). Nawet `PROPOSAL_READY` ma `applied:false`: nie tworzy pull requestu, nie zmienia głównej gałęzi, żadnych wag modelu ani konfiguracji.

## Granice wykonania

- Stały rejestr dwóch implementacji, brak `eval`, dowolnego kodu/promptu, polecenia powłoki, URL, nowych uprawnień, narzędzi wykonawczych AI lub połączeń sieciowych w eksperymencie.
- Zaufany kod testu bundlowany do prywatnego katalogu tymczasowego. Proces Node otrzymuje wyłącznie jawne `argv`, zminimalizowane środowisko bez odziedziczonych sekretów, tryb `--permission` z odczytem tylko katalogu eksperymentu, bez uprawnień do zapisu, uruchamiania innych procesów i wątków. Brak `shell:true`. Tryb uprawnień Node nie jest pełnym sandboxem nieufnego kodu i nie ogranicza sieci w tym wydaniu; **wykonywanie wyłącznie zaufanych eksperymentów z rejestru jest konieczne**. Nie dodawać kodu tworzonego przez LLM jako wykonywalnego wejścia.
- Limit dziecka 15 s z SIGKILL, 64 MiB przestrzeni starego pokolenia V8 (+ 4 MiB semi-space), wynik maks. 64 KiB, plik bundle maks. 1 MiB. To ograniczenie sterty, nie twardy limit całkowitego RSS: raport przedstawia także rzeczywisty maksymalny RSS i zużycie CPU. Biblioteka esbuild w procesie rodzica bundluje jedynie stały, zaufany entrypoint. Po cyklu katalog jest usuwany.
- Maksymalnie jeden aktywny cykl (rezerwacja CAS/lease 120 s), maksymalnie osiem prób na dzień UTC (również awarie liczą się do budżetu), interwał harmonogramu co najmniej 30 minut. Limit jest utrwalony przed uruchomieniem eksperymentu, więc restart nie przywraca wykorzystanego budżetu. Zawieszona próba wygasa, ale nie jest automatycznie ponawiana jako rzekomy udany pomiar. Limit 20 tys. wpisów ledger; bez automatycznego kasowania dowodów. Przekroczenie budżetu, konflikt, niespójny dowód lub brak wspieranej izolacji blokuje uruchomienie.
- ASDNS `DeterministicStateMesh`: osobna baza SQLite WAL, rezerwacja i wynik w łańcuchu SHA-256 z CAS i checkpointem WAL. Raport obejmuje plan, SHA-256 bundla rzeczywiście wykonanego, skróty danych oraz wyjść, czasy, CPU, RSS, wersję Node, klasyfikację i datę. Weryfikacja łańcucha umożliwia wykrycie niespójnej lokalnej edycji; nie jest podpisem niezależnego zewnętrznego notariusza i nie dowodzi autentyczności po przejęciu całego hosta. Brak zapisu lub checkpointu jest stanem błędu, nie sukcesem.

## Następny krok dla rzeczywistej poprawy

Operator przegląda raport i kandydatów w `experiments.ts`; dopiero osobna decyzja, przegląd kodu, dodatkowe testy (w tym reprezentatywne dane produkcyjne bez sekretów) i normalna ścieżka Git/CI mogą promować zmianę do aplikacji. Jeśli zmiana nie daje powtarzalnej korzyści albo pogarsza poprawność, zostaje odrzucona, a kod produkcyjny pozostaje nienaruszony.
