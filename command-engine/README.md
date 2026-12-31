# Bastilla OS 2810 – lokalny silnik administracji Debian 13

Jest to rzeczywisty, **opcjonalny komponent instalowany przez właściciela fizycznego hosta Linux**. Nie jest serwerem HTTP, MCP ani zdalnym SSH. Nie wymaga API OpenAI, Gemini, karty ani usługi chmurowej. Nie stwarza VM i nie pozoruje jej dostępności. Aplikacja webowa i autonomiczna SI pozostają bez `root`, bez `sudo` i bez nieograniczonego terminala systemowego. Administrator nadal ma pełną kontrolę przez standardowe mechanizmy Debian (np. lokalny terminal i własne `sudo`).

## Co potrafi

`bastillactl catalog` wyświetla zamknięty katalog typowanych operacji:

| Operacja | Argument | Zachowanie |
|---|---|---|
| `host.status` | brak | rzeczywiste `/etc/os-release`, jądro, CPU, RAM, dysk, uptime, obecność runtime systemd |
| `package.status` | `--package NAZWA` | odczyt stanu i wersji przez `dpkg-query` |
| `package.install` | `--package NAZWA` | instalacja zadeklarowanego pakietu przez apt, bez usuwania innych pakietów |
| `package.upgrade` | `--package NAZWA` | aktualizacja tylko zainstalowanego, zadeklarowanego pakietu (apt `--only-upgrade`) |
| `package.index_update` | brak | aktualizacja indeksów z istniejących repozytoriów apt |
| `service.status` | `--unit NAZWA.service` | odczyt LoadState, ActiveState, SubState, UnitFileState |
| `service.start`, `service.stop`, `service.restart`, `service.reload` | `--unit NAZWA.service` | zarządzanie konkretną usługą z allowlisty |
| `service.enable`, `service.disable` | `--unit NAZWA.service` | zarządzanie autostartem konkretnej usługi z allowlisty |

Żadna operacja nie przyjmuje dowolnego polecenia, opcji CLI, skryptu ani ścieżki z czatu. Nie ma `package.remove`, `dist-upgrade`, `reboot`, `useradd`, zmian sudoers, zmian kluczy SSH ani polecenia root-shell. Pakiety i usługi krytyczne dla dostępu (SSH, systemd, sieć, broker, niektóre platformowe pakiety) są blokowane w katalogu mutacji; właściciel zarządza nimi bezpośrednio przez standardowy Debian. Agent nie może tworzyć nowych uprawnień sam sobie.

## Instalacja (nie wykonuje się automatycznie)

Właściciel na rzeczywistym Debian 13 przegląda kod i wersję artefaktów przed uruchomieniem z uprawnieniami root. Upewnij się, że istnieją dedykowane konto oraz grupa `bastilla-agent`, bez członkostwa w grupach administracyjnych. Nie udostępniaj temu kontu kluczy SSH właściciela, root ani szerokich praw do hosta. `bastilla-autonomous` nie otrzymuje dostępu do tego socketu przez sam fakt uruchomienia systemu.

```sh
python3 -m unittest discover -s command-engine -v
# Polecenie poniżej uruchamia wyłącznie właściciel po przeglądzie plików:
sudo sh command-engine/install.sh --install
```

Instalator kopiuje wyłącznie pliki komponentu, tworzy root-owned katalogi polityki i logów i zachowuje istniejący plik polityki. Nie włącza socketu, nie startuje usługi, nie tworzy kont, nie zmienia sudoers ani nie podaje hasła. Domyślna polityka nie pozwala agentowi na żadną mutację. Przed aktualizacją zainstalowanego brokera właściciel zatrzymuje socket/usługę dopiero po upewnieniu się, że nie ma aktywnego zadania apt.

Po zapoznaniu się z plikiem `/etc/bastilla/command-policy.json` owner może **osobno** zdecydować o uruchomieniu:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now bastilla-command.socket
```

Przykład polityki (dopiero po rzeczywistej decyzji właściciela, nie jako domyślny grant):

```json
{
  "version": 1,
  "allowed_users": ["bastilla-agent"],
  "install_packages": ["jq"],
  "upgrade_packages": ["jq"],
  "manage_services": [],
  "allow_index_update": false
}
```

Po zmianie polityki należy zrestartować **broker**, gdy nie wykonuje zadania. Socket ma `root:bastilla-agent` i `0660`; każdy klient jest sprawdzany przez jądro Linux przez `SO_PEERCRED`, dodatkowo na podstawie UID z polityki. Sam dostęp do grupy socketu nie daje praw mutacji. Katalog polityki nie może być zapisywalny przez użytkownika agenta, a katalogi decyzji właściciela i audytu mają tryb `0700`. Usługa działa jako root tylko dlatego, że to ona wykonuje ściśle ograniczone polecenia apt/systemctl po autoryzacji; agent nie działa jako root.

## Przykład – od planu do operacji

1. Agent/owner wykonuje odczyt przez lokalny socket:

```sh
bastillactl run host.status
bastillactl run package.status --package jq
bastillactl run service.status --unit cron.service
```

2. Agent lokalnie przedstawia plan (apt używa `--simulate`, usługi przedstawiają tylko argumenty bez wykonania). Każdy plan otrzymuje losowy `request_id`; żaden plan nie zużywa zgody właściciela i nie przeprowadza mutacji:

```sh
bastillactl plan package.install --package jq
```

3. Właściciel sprawdza **dokładnie** wybrany pakiet, plan i jego identyfikator. Zgoda jest wydawana wyłącznie ręcznie w zaufanym terminalu roota (nie przez czat/API), związana z UID agenta, akcją, argumentami i identyfikatorem. **Instalacja apt może doinstalować zależności oraz uruchamiać skrypty pakietów z istniejących, zaufanych przez właściciela repozytoriów.** Zgoda dotyczy operacji na tym pakiecie, nie zamrożonej wersji całej transakcji resolvera. Właściciel ma zwykłe narzędzia apt do dokładnego pinowania i kontroli wszystkich zależności.

```sh
# REQUEST_ID należy skopiować z powyższej odpowiedzi planu; to nie jest sekret ani klucz API.
# Owner zatwierdza świadomie, tylko jeśli zgadza się z działaniem.
uid=$(id -u bastilla-agent)
sudo bastillactl approve package.install --package jq --id REQUEST_ID --uid "$uid" --ttl 300 --confirm
```

4. Agent wykonuje **ten sam** identyfikator i parametry:

```sh
bastillactl run package.install --package jq --id REQUEST_ID
bastillactl run package.status --package jq
```

Brak zgody, wygaśnięcie, próba zmiany UID, akcji lub parametrów powodują odmowę. Każda autoryzacja jest jednokrotna, a trwały znacznik zużytego ID uniemożliwia ponowne utworzenie zgody dla tego samego ID. Nie należy ponawiać operacji po timeout/niepewnym wyniku: zawsze wykonać osobny odczyt `package.status` lub `service.status`. Zachowany jest rozdział między kodem wyjścia polecenia i dowodem stanu po operacji (`state_verified=false` przy mutacjach). Błąd apt może oznaczać częściową transakcję; inspekcja/naprawa `dpkg` to zadanie właściciela, broker nie uruchamia naprawy automatycznie.

API lokalne (maksymalnie 4096 bajtów, jedna linia UTF-8 JSON na połączenie):

```json
{"request_id":"0123456789abcdef0123456789abcdef","action":"service.status","args":{"unit":"cron.service"},"dry_run":false}
```

Odpowiedź zawiera rzeczywisty wynik polecenia, ograniczone metadane odczytu, kod wyjścia, czas, wielkości i SHA-256 stdout/stderr. Surowe logi usług/pakietów nie są przesyłane do modelu. Poziom sieciowy to wyłącznie lokalny socket; **nie należy** publikować tego protokołu nawet za pośrednictwem Cloudflare, HTTP, MCP lub relay. Node/backend może używać ograniczonego, lokalnego CLI bez powłoki; powinien traktować tylko faktyczne `ok` i `code` jako stan operacji, nie interpretować opisu modelu.

## Audyt i weryfikacja

Log `/var/log/bastilla-command/audit.jsonl` pozostaje root-only. Każdy poprawnie przyjęty wniosek, plan, zgoda, jej użycie i wynik są wiązane łańcuchem SHA-256. Operacja mutująca nie rozpocznie się, jeśli trwały zapis audytu się nie powiedzie. Kod błędu nie ujawnia surowych sekretów. Łańcuch wykrywa przypadkową zmianę/korupcję; nie chroni przed celową pełną podmianą logu przez osobę mającą root (nie jest to podpis zewnętrzny ani nieusuwalny log).

```sh
sudo bastillactl verify-audit
```

Testy bez uprawnień root, bez realnego instalowania pakietów lub kontroli usług:

```sh
python3 -m unittest discover -s command-engine -v
python3 -I command-engine/engine.py catalog
python3 -I command-engine/engine.py local-check host.status
python3 -I command-engine/engine.py local-check package.status --package dpkg
```

`local-check` wykonuje wyłącznie odczyt bez instalacji daemonu, pod bieżącym UID. Testy regresji używają m.in. fikcyjnych wyników mutacji z wstrzykniętego runnera i rzeczywistych prób odczytu/CLI; nie są dowodem wykonania pakietów na docelowej VM. W AI Studio może nie działać systemd, nawet jeśli w `/etc/os-release` widoczny jest Debian. Brak rzeczywistej VM, systemd, apt lub dpkg nie jest zastępowany symulacją. Pełny test daemonu oraz zatwierdzonej mutacji jest wymagany po przeglądzie przez ownera i instalacji na rzeczywistym, prywatnym hoście Debian; najlepiej najpierw na jednorazowej VM.
