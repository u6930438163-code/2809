# Bridge 2809 v3

Prototyp bezpośredniej transmisji HTTP między dwoma procesami. Obsługuje skończone strumienie dowolnych bajtów. A ma skonfigurowany adres B. Przy wysyłaniu A zapisuje bloki w B, przy pobieraniu A czyta bloki z B. Przez MCP stdio przechodzą identyfikatory i statystyki. Nie trzeba wysyłać treści obiektów do modelu. Moduł nie zmienia aktywnego konektora tekstowego v2.

## Uruchomienie lokalne

W katalogu repozytorium z Node.js 24 uruchom w Bash poniższy przykład. Używa dwóch losowych kluczy sesji i prywatnego katalogu. Zatrzymanie procesów nie usuwa zapisanych danych. Jeśli chcesz wznowić pracę po zamknięciu terminala, zachowaj ścieżkę katalogu i skonfiguruj klucze w menedżerze sekretów.

```bash
umask 077
ROOT=$(mktemp -d)
KEY_A=$(openssl rand -hex 32)
KEY_B=$(openssl rand -hex 32)
BRIDGE_ROOT="$ROOT/b" BRIDGE_KEY="$KEY_B" PORT=8811 node scripts/bridge-v3.mjs serve &
PID_B=$!
BRIDGE_ROOT="$ROOT/a" BRIDGE_KEY="$KEY_A" PORT=8810 \
 BRIDGE_PEER=http://127.0.0.1:8811 BRIDGE_PEER_KEY="$KEY_B" node scripts/bridge-v3.mjs serve &
PID_A=$!
```

Po uruchomieniu serwerów przekaż plik, np. package.json. Funkcja przekazuje klucz przez standardowe wejście curl.

```bash
bridge_request() {
  local key="$1"
  shift
  printf 'header = "Authorization: Bearer %s"\n' "$key" | curl -fsS --config - "$@"
}
ID=$(bridge_request "$KEY_A" -H 'Content-Type: application/json' --data-binary @package.json http://127.0.0.1:8810/ingest | node -pe 'JSON.parse(require("fs").readFileSync(0)).id')
bridge_request "$KEY_A" -X POST "http://127.0.0.1:8810/push/$ID"
bridge_request "$KEY_B" "http://127.0.0.1:8811/data/$ID" -o "$ROOT/copy.json"
cmp package.json "$ROOT/copy.json"
```

Ponów POST z tym samym ID po przerwaniu transferu. Zmień push na pull, aby skopiować obiekt z B do A, używając jego identyfikatora z B. Dla dużych plików zamiast --data-binary użyj -X POST --upload-file z typem application/octet-stream. Zakończ procesy poleceniem `kill "$PID_A" "$PID_B"`.

## Sterowanie MCP

Uruchom jako proces stdio klienta MCP poleceniem `node scripts/bridge-v3.mjs mcp` z BRIDGE_LOCAL=http://127.0.0.1:8810 i BRIDGE_KEY ustawionym na klucz A. Narzędzia bridge_push oraz bridge_pull przyjmują jeden argument id (64 małe znaki szesnastkowe). Host MCP nie potrzebuje klucza B. Długie zadania wykonują się synchronicznie. Ustaw limit klienta odpowiedni dla wielkości obiektu. Nie przesyłaj kluczy w treści czatu.

## Format i ograniczenia

- POST /ingest czyta ciało żądania porcjami. Zapisuje typ MIME bez parametrów. GET /data/{id} odtwarza obiekt w kolejności z manifestu.
- PUT, HEAD i GET /blocks/{sha256} dotyczą bloków do 4 MiB. Hash dotyczy bajtów przed kompresją. Maksymalnie cztery bloki są przesyłane równolegle. Próbka 32 KiB decyduje o próbie gzip. Kompresja jest stosowana tylko wtedy, gdy skraca blok.
- PUT, HEAD i GET /objects/{id} obsługują manifest JSON z type i blocks. ID to SHA-256 bajtów manifestu. Kolejność i wielokrotność bloków są istotne. Limit 16 384 bloków daje do 64 GiB na obiekt przy wystarczającej pojemności dysku. Większy strumień wymaga podziału na obiekty.
- Pole wire liczy bajty ciał PUT bloków po kompresji. Pomija zapytania HEAD, nagłówki, manifest i dodatkowe lokalne odczyty. Przyjęcie zapisu przez system operacyjny nie jest gwarancją trwałości po utracie zasilania.
- Wznowienie działa na poziomie pełnych bloków. Jeśli przerwano źródłowy ingest, powtórz go z tym samym wejściem. Niedokończone transfery mogą pozostawić bloki. Nie ma automatycznego usuwania danych ani rozliczania użytkowników.
- Serwer nasłuchuje tylko na 127.0.0.1. Klucz daje pełny dostęp do danej instancji, także do operacji na ustalonym partnerze. Stosuj osobne katalogi i klucze. Połączenie między maszynami wymaga chronionego transportu, np. uwierzytelnionego tunelu HTTPS z limitami ruchu. Nie skonfigurowano tunelu produkcyjnego. To transport HTTP, bez obsługi WebRTC, UDP czy ciągłych sesji audio na żywo.

## Testy

`node scripts/bridge-v3.test.mjs` uruchamia dwie lokalne instancje HTTP i proces sterujący MCP. Sprawdza oba kierunki, wznowienie, odrzucenie uszkodzonej treści, autoryzację, deduplikację i typy danych.

`node scripts/bridge-v3.test.mjs --large` dodatkowo przesyła 16 000 000 000 pseudolosowych bajtów z klienta do B po HTTP i pobiera je z powrotem do sprawdzenia SHA-256. Wymaga ponad 18,2 GB wolnego miejsca. Dane testowe trafiają do tymczasowego katalogu w bieżącym katalogu. Test usuwa go po zakończeniu.
