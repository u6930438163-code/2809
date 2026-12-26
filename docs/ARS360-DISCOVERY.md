# ARS-360 Discovery (2809)

Tryb `ars odkryj` na czacie działa bez LLM i bez danych operatora. Silnik nie przegląda internetu i nie generuje faktów empirycznych bez dowodów. Zaczyna od jawnie zdefiniowanego języka logiki klasycznej (domyślnie P, Q), tworzy wszystkie interpretacje, mapuje je na sferę S² z antypodami, generuje formuły, porównuje ich tablice prawdy i klasyfikuje je jako KNOWN / EXCLUDED / HOLD / CONFLICT. Na przykład sam wykrywa równoważność P => Q oraz !Q => !P przy zerowej liczbie obserwacji. Znana metoda tablic prawdy; nie jest to dowód odkrywania faktów z niczego.

## Użycie

- Czat: `ars odkryj` albo `/discover`.
- Czat z ograniczeniami: `ars odkryj {"variables":["A","B","C"],"clauses":[["A"],["!A","B"],["!B","C"]]}`
- Narzędzie GPT-OSS/Mitek: `ars360_discover`, opcjonalne pole tekstowe `inputJson`.
- API lokalne w TypeScript: `discoverSphericalRelations()` zwraca modele, współrzędne, hipotezy, świadków i kontrprzykłady.
- `SphericalDiscoverySession` przyjmuje nowe klauzule przez `observe`, odrzuca sprzeczne aktualizacje atomowo, wytwarza migawkę przez `snapshot`. Przy ponownym uruchomieniu można przywrócić migawkę. Czat i narzędzie są bezstanowe, nie zapisują hipotez jako faktów.

Klauzule: tablica OR wewnątrz zewnętrznego AND. `!A` to negacja A. Puste zewnętrzne [] oznacza brak założeń; pusta klauzula wewnętrzna oznacza sprzeczność. Maksymalnie 6 zmiennych i 128 klauzul. Złożoność wykładnicza względem liczby symboli (2^n), geometria służy wizualizacji, nie zastępuje wymienienia modeli.

## Testy

`node --test src/utils/ars360-discovery.test.ts` (Node 24) lub `npm test` w środowisku projektu. Testy obejmują 256 kombinacji ukrytego stanu i maski obserwacji — nierozstrzygalne wartości pozostają HOLD. Własności formalne nie oznaczają odkrycia fizycznego ani autonomicznej inteligencji ogólnej.

## Dual Sphere — dwie strony i pełna przestrzeń modeli

Komenda `ars dual` odtwarza brakującą stronę formuły P => Q. Komenda `ars dual {"left":"P => Q"}` wyszukuje równoważny zapis. Podaj tylko right, aby odtworzyć lewą stronę, albo obie strony, aby niezależnie porównać ich wartości w każdej interpretacji. Unicode ¬, ⇒, ∧, ∨, ⊕, ≡ są obsługiwane. Narzędzie GPT-OSS/Mitek: `ars360_dual_sphere`.

Cała sfera to wszystkie 2^n interpretacji. Cztery sektory TT, TF, FT, FF rozróżniają zgodność i różnicę stron. Silnik zwraca równoważności z ograniczonej biblioteki wzorców, pełną kanoniczną DNF, świadków różnic oraz informację, czy równoważność jest globalna, czy wynika jedynie z klauzul. Nie tworzy faktów empirycznych i nie rozwiązuje jeszcze dowolnych równań algebraicznych. 10 nowych testów obejmuje m.in. wszystkie 16 funkcji boolowskich dwóch zmiennych i odtwarzanie w obu kierunkach.
