# Bastilla: katalog badań i technicznego dziedzictwa

Katalog jest lokalnym pomocnikiem przeglądu, nie mechanizmem automatycznego uczenia
modelu, wykonania kodu, replikacji repozytoriów ani importu rozmów.
Nie zakłada dostępu do starych usług, maszyn wirtualnych lub prywatnych danych.
Źródło jest dowodem wersji kodu, a nie dowodem działania wdrożonego systemu.

| Koncepcja | Zakres przeglądu | Warunek akceptacji |
| --- | --- | --- |
| ARS-360 | Relacje, niezmienniki, eliminacja, testy właściwości | Powtarzalny wynik, ograniczenia i osobny benchmark |
| ASDNS | WAL, spójność stanu, koordynacja, deterministyczne zdarzenia | Test współbieżności, awarii i rollbacku |
| Lambda SI | Obsługa żądań, pochodzenie odpowiedzi modelu | Jawny rzeczywisty dostawca, błąd zamiast fikcyjnej odpowiedzi |
| Project_cyberlife | Bezpieczna konfiguracja i integralność | Przegląd uprawnień, CVE, rzeczywiste potwierdzenie stanu |
| Project_linux_client | Integracje czatu i MCP | Test lokalny, jawna autoryzacja, brak ujawniania poświadczeń |
| Debian | Odtwarzalny build, pakiety, aktualizacje | Przypięte źródła, SBOM, sumy kontrolne i test rozruchu |

Nie wszystkie te źródła są dostępne ani automatycznie zweryfikowane.
Tabela jest listą hipotez roboczych, nie stwierdzeniem osiągnięć badawczych,
nie stanowi zezwolenia na kopiowanie kodu, zmianę licencji lub dodawanie uprawnień.

## Weryfikacja jawnie wybranych źródeł

1. Lokalnie przygotuj zwykły checkout Git repozytorium, które właściciel
   wyraźnie zezwolił przeglądać. Katalog nie klonuje ani nie pobiera.
2. Ustal pełny SHA commitu i opcjonalnie SHA wersji bazowej. Ręcznie wybierz
   niepoufne pliki techniczne. Nie wpisuj ścieżek z danymi użytkownika,
   historią, logami, tokenami ani kluczami.
3. Poza repozytoriami utwórz prywatny plik JSON (uprawnienia 0600).
   Przykład dla lokalnej kopii `2809`:
```json
[
  {
    "owner": "u6930438163-code",
    "repository": "2809",
    "checkout": "2809",
    "commit": "0debf496edf161c1a3e1a6dda17bf9196c679df2",
    "reviewed_paths": ["ars360_xy_engine_v5.py", "src/lib/ars360.test.ts", "arsdns/stateMesh.ts", "arsdns/arsdns.test.ts"]
  }
]
```
4. Uruchom z obecnego checkoutu aplikacji:
```bash
python3 knowledge-engine/catalog.py \
  --root /path/to/owner-workspace \
  --manifest /path/outside/repos/sources.json \
  --output /path/outside/repos/evidence.json
```
Checkout musi być bezpośrednim podkatalogiem jawnego workspace. Program odrzuca
inne konta, niedopasowane adresy origin, dowiązania, ruchome refy i wybrane kategorie
poufnych ścieżek. Nie czyta treści zwykłych plików: raportuje ścieżkę, rozmiar i
identyfikator blobu ze wskazanego drzewa commitu. Opcjonalny `base` porównuje
wybrane pliki z drugim pełnym SHA i rozpoznaje dodanie, zmianę lub usunięcie.
Raport i manifest muszą znajdować się poza checkoutami; raport nie nadpisuje
istniejącego pliku i nie jest wysyłany. Nie należy go automatycznie publikować.

5. Przejrzyj licencję i wybrane różnice lokalnie, zanim zezwolisz na jakiekolwiek
   wykorzystanie. Wykrycie pliku LICENSE lub COPYING nie rozstrzyga licencji.
   Brak pliku również nie oznacza uprawnienia do kopiowania.
6. Ręcznie zatwierdź jedynie bezpieczny, testowalny pomysł; dodaj niezależny test
   regresji. Nie uruchamiaj kodu z historii bez oddzielnego przeglądu.

Testy samego katalogu: `cd knowledge-engine && python3 -m unittest -v`.
