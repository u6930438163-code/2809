# SYSTEM 2810 — kontrolowana migracja na własny Debian 13

To instrukcja dla **rzeczywistego hosta z uprawnieniami właściciela**,
bez założenia, że VM już istnieje. Nie uruchamiamy ani nie kupujemy
maszyny, nie obchodzimy limitów hostingu, nie aktywujemy billingu.
AI Studio Preview i Cloudflare Workers nie są pełną maszyną Debian.
Jeżeli nie masz maszyny z SSH, przygotowanie repozytorium i backupy nie
tworzą fizycznego ani wirtualnego hosta.

## 1. Dostęp właściciela, oddzielony od procesu SI

Na swoim urządzeniu wygeneruj **nowy klucz właściciela Ed25519**.
Nie zastępuj starego pliku klucza. Ustaw własną frazę zabezpieczającą:

```bash
ssh-keygen -t ed25519 -a 100 -f "$HOME/.ssh/system2810_owner" -C "system2810-owner"
```

Wyłącznie zawartość pliku `system2810_owner.pub` należy dodać do hosta.
Klucz prywatny zostaje na urządzeniu, nie w GitHubie, czacie, danych
uczących SI, AI Studio Secrets czy skryptach cloud-init. Klucz właściciela
nie jest używany przez automatyzację AI. W razie potrzeby stwórz osobny,
minimalnie uprawniony klucz techniczny i ogranicz jego dostęp.

`cloud-init.example.yaml` jest przykładową konfiguracją **nowej**
autoryzowanej VM Debian 13. Podmień tekst
`REPLACE_WITH_YOUR_PUBLIC_KEY` na publiczny klucz właściciela (cały
wiersz powinien mieć format `ssh-ed25519 <base64> <komentarz>`).
Nie uruchamiaj niewypełnionego przykładu; bez poprawnego klucza
zdalne logowanie będzie niemożliwe. Administrator `bastilla-owner`
może korzystać z `sudo` na **swojej** VM przez SSH; bezpośrednie SSH
do roota oraz hasła są wyłączone. Konto aplikacji `bastilla-agent`
jest odrębne, bez hasła, bez logowania SSH, bez uprawnień sudo i Docker.
Nie przekazuj SI klucza administratora ani uprawnień root.
Konfiguracja instalacji Node 24 i aplikacji jest odrębnym etapem;
przykład nie obiecuje gotowego modelu vLLM ani dostępu GPU.

Po utworzeniu hosta przez jego dostawcę zweryfikuj fingerprint klucza
SSH serwera w zaufanej konsoli VM lub innym niezależnym źródle. Dopiero
wtedy dodaj zweryfikowany klucz hosta do swojego `known_hosts`.
Nigdy nie wyłączaj `StrictHostKeyChecking` i nie akceptuj nieznanego
fingerprintu automatycznie. Sprawdź logowanie:

```bash
HOST='<rzeczywisty adres własnej VM>'
ssh -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes \
  -i "$HOME/.ssh/system2810_owner" "bastilla-owner@$HOST"
```

Skrypt `check_debian_host.sh` bada wersję systemu, wymagane lokalne
narzędzia, konto techniczne i wolne miejsce bez zapisu, połączeń
sieciowych oraz zmiany usług:

```bash
bash migration/check_debian_host.sh --data-parent /var/lib/bastilla --min-free-mib 4096
```

Rozmiar dobierz do kopii oraz przewidywanego zapasu; nie wnioskuj
o dostępności GPU, modelu ani połączeniu SSH z wyniku tego skryptu.
Przygotowanie konta/hosta oraz aplikacji musi nastąpić oddzielnie,
z uprawnieniami właściciela i po jego decyzji co do zasobów.

## 2. Przygotowanie migracji danych

Najpierw potwierdź, który projekt i host **faktycznie** obsługuje
SYSTEM 2810, gdzie znajduje się jego `BASTILLA_DATA_DIR`, oraz
commit odpowiadający uruchomionemu kodowi. Nie zgaduj adresu hosta.
Repozytorium GitHub nie zawiera prywatnego stanu rozmów ani
sekretów runtime. Nie kopiuj katalogu domowego i sekretów wraz z kodem.

1. Zabezpiecz istniejące środowisko: pozostaw kopię starej instalacji i
   konfiguracji (kontrolowany dostęp wyłącznie właściciela).
2. Wykonaj testową kopię danych, uruchom `verify` i przećwicz odzyskiwanie
   do nowego katalogu. Zobacz `../backup/README.md`.
3. Przed finalną migracją uzgodnij okno przerwy; zatrzymaj na **starym**
   hoście rzeczywisty backend i wszystkie jego procesy zapisujące
   dane. Przerwa eliminuje ryzyko niezgodności kilku baz i plików.
   Ustal ich faktyczne nazwy — nie zakładaj, że istnieją jednostki
   z dawnych skryptów wdrożeniowych.
4. Wykonaj ostatnią kopię, zachowaj zaufany `manifestSha256` poza
   snapshotem. Nie uruchamiaj ponownie starego writera podczas
   końcowego przełączenia, jeśli nie chcesz rozbieżnych historii.

Przygotowana kopia ma wyłącznie katalog `files/` i `manifest.json`.
Nie wysyłaj jej przez publiczne repozytorium ani publiczny link.

## 3. Transfer z uwierzytelnionym SSH

Poniższy przykład zakłada, że wcześniej zweryfikowano host key,
`SNAPSHOT` jest istniejącą, zweryfikowaną kopią, a właściciel loguje się
swoim kluczem. Wygeneruj **nowy, unikalny** katalog staging na docelowym
hoście i zachowaj jego ścieżkę. Nie powtarzaj transferu na żadną starą
ścieżkę:

```bash
REMOTE_STAGE=$(ssh -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes \
  -i "$HOME/.ssh/system2810_owner" "bastilla-owner@$HOST" \
  'umask 077; mktemp -d "$HOME/2810-migration.XXXXXX"')
```

Przed transferem sprawdź, czy `REMOTE_STAGE` zawiera zwróconą przez
własny host rzeczywistą ścieżkę, a nie błąd lub pustą wartość.
Transfer nie nadpisuje istniejących danych, odbywa się do świeżego
stagingu:

```bash
test -n "$REMOTE_STAGE" && test -d "$SNAPSHOT" || exit 1
rsync -r --ignore-existing --protect-args \
  --chmod=Du=rwx,Dgo=,Fu=rw,Fgo= \
  -e "ssh -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes -i $HOME/.ssh/system2810_owner" \
  "$SNAPSHOT/" "bastilla-owner@$HOST:$REMOTE_STAGE/snapshot/"
```

Na nowym hoście uruchom z autoryzowanego checkoutu repo (ten sam commit
co w momencie kopii) narzędzie `verify`, wskazując rzeczywisty staging
i skrót z zaufanego miejsca:

```bash
RECEIVED='<rzeczywista ścieżka staging>/snapshot'
EXPECTED_SHA256='<zaufany skrót manifestu>'
python3 backup/state_backup.py verify --backup "$RECEIVED" --manifest-sha256 "$EXPECTED_SHA256"
```

## 4. Odzyskanie do nowej ścieżki i testy

Nie importuj nadpisująco do działającego katalogu danych. Właściciel
wybiera nową ścieżkę pod prywatnym katalogiem danych usługi.
Po weryfikacji kopii i przy wyłączonej docelowej usłudze:

```bash
RESTORED="/var/lib/bastilla/recovered-$(date -u +%Y%m%dT%H%M%SZ)"
sudo python3 backup/state_backup.py restore --backup "$RECEIVED" --destination "$RESTORED" --manifest-sha256 "$EXPECTED_SHA256" --dry-run
sudo python3 backup/state_backup.py restore --backup "$RECEIVED" --destination "$RESTORED" --manifest-sha256 "$EXPECTED_SHA256"
# Tylko po RESTORE_VERIFIED i ręcznym potwierdzeniu nowej ścieżki:
sudo chown -R --no-dereference bastilla-agent:bastilla-agent "$RESTORED"
```

Dopiero po pomyślnym wyniku skonfiguruj docelową **istniejącą, sprawdzoną**
usługę tak, aby `BASTILLA_DATA_DIR` wskazywała odzyskany katalog.
Pozostaw wcześniejszy katalog bez zmian. Zainstaluj kod, Node 24 i
zablokowane zależności zgodnie z konfiguracją aktualnego repozytorium;
uruchom lint, build i testy. Osobno uzupełnij wymagane sekrety
w prywatnej konfiguracji hosta (np. systemd EnvironmentFile
własności root, tryb 0600, bez wypisywania wartości do terminala/czatu).
Nie publikuj `.env` ani tokenów na GitHubie. Używaj oryginalnie
autoryzowanych endpointów i kluczy; nie włączaj płatnego API.

Uruchom docelową usługę jako `bastilla-agent`, początkowo tylko
w prywatnej sieci. Zweryfikuj:
- `/health`, logi i rzeczywisty proces backendu;
- logowanie właściciela, odczyt historii, pamięci i zadań po migracji;
  kopia może zawierać hashe sesji, więc zweryfikuj/re-autoryzuj sesje
  operatora przed wystawieniem publicznym;
- rzeczywistą inferencję właściwego modelu (vLLM/Gemini), identyfikator
  dostawcy, obsługę błędu i konfigurację Vision;
- rzeczywisty transport MCP z autoryzacją i neutralny test odpowiedzi.
  Nie używaj tekstowej deklaracji agentOnline jako dowodu działania modelu;
- brak utraty danych i dotychczasowych funkcji, synchronizację GitHub;
  zewnętrzny Firebase/Cloudflare/Drive itp. wymaga osobnego sprawdzenia.

Po testach przełącz ingress/tunel na nową, zabezpieczoną usługę.
Nie włączaj dwóch równoległych writerów ani dwóch agentów na jednym
identyfikatorze relay, jeżeli prowadziłoby to do powtórzeń operacji.
Dopiero po decyzji właściciela można wyłączyć starą instancję.

## 5. Wycofanie zmiany

Gdy nowe wdrożenie nie przechodzi testów, nie usuwaj żadnych danych,
nie cofaj gałęzi na siłę i nie modyfikuj kopii. Zatrzymaj docelowego
writera, zabezpiecz jego ewentualny nowy stan osobnym snapshotem,
przywróć poprzedni wskazany katalog/endpoint na podstawie zapisanej
konfiguracji i przetestuj starą instancję. Jeśli nowy system przyjął już
zmiany użytkownika, nie nadpisuj nimi starej bazy: zachowaj oba snapshoty
i uzgodnij kontrolowane scalenie.

Migracja jest ukończona dopiero po odtworzeniu i testach na rzeczywistym
hoście. Samo pomyślne wykonanie lokalnych testów backupu nie oznacza,
że taka VM istnieje ani że AI Studio/Cloudflare już do niej kierują.
