# SYSTEM 2810 — prywatne kopie stanu i odzyskiwanie

Narzędzie `state_backup.py` działa bez zewnętrznych usług, kont, API i płatności.
Używa wyłącznie Pythona 3.10+ oraz jego biblioteki SQLite. Nie uruchamia
instalatora, nie loguje się na obcy serwer i nie kasuje ani nie nadpisuje danych.

## Co zachowuje

Wskaż **rzeczywisty** katalog danych aplikacji (`BASTILLA_DATA_DIR`;
jeśli zmienna nie jest ustawiona, backend używa katalogu `data` względem
swojego katalogu roboczego). Obecnie obejmuje on m.in.:
- `bastilla-state.db` — rozmowy, pamięć, kolejka i uwierzytelnianie operatora,
- `arsdns-mesh.db` — stan synchronizacji ASDNS,
- `plus-memory.db` — pamięć i automatyzacja SI+,
- inne zwykłe pliki i puste katalogi znajdujące się w jawnie wybranym źródle.

Każda baza SQLite jest rozpoznawana po nagłówku i kopiowana przez
`sqlite3.Connection.backup` z obsługą WAL. Nie kopiujemy bezpośrednio
pliku bazy działającej aplikacji ani jej plików `-wal`, `-shm`, `-journal`.
Snapshot ma postać samodzielnych baz i jest sprawdzany przez
`PRAGMA integrity_check`. Pojedynczy snapshot SQLite jest spójny także
przy aktywnym WAL; kilka osobnych baz i zwykłe pliki NIE tworzą jednak
jednej transakcji. **Do migracji całego systemu wstrzymaj wszystkie procesy
zapisujące dane na źródłowym hoście**, aż skończy się kopia. W przeciwnym
razie narzędzie nie gwarantuje wspólnej chwili migawki. SQLite w trybie
tylko do odczytu może korzystać z własnej infrastruktury współdzielonego
dostępu do WAL; zwykłe pliki są czytane i sprawdzane bez modyfikacji.

To nie jest obraz VM ani pełny backup systemu plików. Nie kopiuje
automatycznie kodu, plików `.env`, ustawień AI Studio, sekretów Cloudflare,
Firebase, GitHub, kluczy SSH, danych zewnętrznych usług ani danych
przeglądarki. Jeśli masz osobny magazyn danych, uwzględnij go osobno w
autoryzowanym procesie migracji. Wyłączone są symlinki, urządzenia,
sockets i pozostałe pliki specjalne; narzędzie zgłasza błąd zamiast je
pomijać. Nieoczekiwane/osierocone sidecary i uszkodzone pliki .db również
blokują backup.

## Użycie

Na hoście mającym dane, z repozytorium i konta uprawnionego do ich odczytu:

```bash
SOURCE=/ścieżka/do/rzeczywistego/katalogu/danych
SNAPSHOT="$HOME/system2810-snapshot-$(date -u +%Y%m%dT%H%M%SZ)"
python3 backup/state_backup.py backup --source "$SOURCE" --destination "$SNAPSHOT" --dry-run
python3 backup/state_backup.py backup --source "$SOURCE" --destination "$SNAPSHOT"
python3 backup/state_backup.py verify --backup "$SNAPSHOT"
```

Dostosuj dokładną ścieżkę źródłową po potwierdzeniu konfiguracji **działającego**
backendu. Katalog nadrzędny `SNAPSHOT` musi istnieć, a sam `SNAPSHOT` nie.
Opcjonalnie `--sqlite-timeout 600` pozwala na dłuższy backup dużej bazy.
Wynik `BACKUP_VERIFIED` zawiera liczbę plików, rozmiar i
`manifestSha256`. Zachowaj ten skrót poza kopią, w prywatnym zaufanym miejscu.

Przywrócenie na tym samym lub innym hoście:

```bash
RESTORED="$HOME/system2810-recovered-$(date -u +%Y%m%dT%H%M%SZ)"
# Wprowadź skrót wyemitowany przez poprzednie BACKUP_VERIFIED.
EXPECTED_SHA256='<zaufany skrót SHA-256 manifestu>'
python3 backup/state_backup.py restore --backup "$SNAPSHOT" --destination "$RESTORED" --manifest-sha256 "$EXPECTED_SHA256" --dry-run
python3 backup/state_backup.py restore --backup "$SNAPSHOT" --destination "$RESTORED" --manifest-sha256 "$EXPECTED_SHA256"
```

`--dry-run` nigdy nie tworzy katalogu docelowego. Przywracanie zawsze
wymaga **nowej** ścieżki, odmawia nadpisania istniejącego katalogu i
weryfikuje pełną zawartość przed oraz po kopiowaniu. Nie jest ono
równoznaczne z uruchomieniem backendu. Po `RESTORE_VERIFIED` operator
testuje nową instancję przed przełączeniem. Jeżeli narzędzie zwróci
błąd, katalog niekompletny może pozostać — nie usuwamy go automatycznie.
Nie aktywuj go; zidentyfikuj problem i wybierz nową ścieżkę.

## Bezpieczeństwo i przenoszenie

Snapshot i przywracane pliki mają restrykcyjne uprawnienia
(katalogi 0700, pliki 0600). Uprawnienia te **nie szyfrują zawartości**.
Backup może zawierać prywatne rozmowy, pamięć, zadania oraz hashe
uwierzytelnienia; trzymaj go na szyfrowanym nośniku lub zabezpieczonym
magazynie właściciela, nie w GitHubie, publicznym R2 ani URL.
Do transferu użyj zweryfikowanego SSH (zobacz `../migration/README.md`).
Manifest zawiera SHA-256 każdego pliku, ich rozmiary i typy; weryfikowane
są braki i dodatkowe ścieżki. Sam manifest nie jest podpisem: do ochrony
przed podmianą całej kopii podaj oddzielnie przechowywany zaufany skrót
`--manifest-sha256`. Nie udostępniaj backupu ani treści sekretów agentom.

## Testy

```bash
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s backup -p 'test_*.py' -v
```

Testy używają wyłącznie katalogów tymczasowych i prawdziwych baz SQLite.
Sprawdzają zapis pozostający tylko w WAL, odtworzenie i późniejszy zapis
nieuwzględniony w migawce, uszkodzenie kopii, integralność, manifest,
odrzucanie symlinków, dry-run i brak nadpisywania. Nie testują zdalnej
maszyny ani infrastruktury chmurowej.
