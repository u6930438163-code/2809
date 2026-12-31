# Bastilla: kontrolowany rozwój jądra Debian 13

Czat może proponować zmianę źródeł i konfiguracji oraz wyświetlać plan, diff,
wyniki kontroli i hashe pakietów. Nie może automatycznie zatwierdzać nowego kodu,
instalować jądra, restartować hosta ani przejmować roota. Zmiany wymagają właściciela
i jego zatwierdzenia dokładnej wersji źródeł, konfiguracji i celu. To jest
narzędzie deweloperskie, nie gotowe niestandardowe jądro.

## 1. Pozyskanie i przegląd

W izolowanym, nieprodukcyjnym środowisku Debian 13 właściciel może pobrać źródła
ze standardowego, podpisanego archiwum Debian. Użyj oficjalnych repozytoriów
`trixie`, właściwego pakietu kluczy Debian i mechanizmów weryfikacji APT.
Nie stosuj `trusted=yes`, `--allow-unauthenticated` ani wyłączania walidacji.
Włącz podpisane repozytorium źródłowe `deb-src` zgodnie z dokumentacją Debian,
zweryfikuj pochodzenie i wersję pakietu `linux` w APT oraz pobierz źródło przez
`apt-get source linux` jako nieuprzywilejowany użytkownik. Zachowaj pełną wersję
i metadane pochodzenia.

Następnie przygotuj rozpakowane źródło jako samodzielny lokalny checkout Git
lub wybierz wcześniej zaufany lokalny checkout. Zweryfikuj licencję i kompletność,
przejrzyj diff proponowanych zmian, zapisz zatwierdzony commit i pełny SHA.
Lokalny hash nie zastępuje podpisu pochodzenia: skrypt nie pobiera źródeł
i polega na osobnym przeglądzie właściciela.
Konfigurację zacznij od aktualnego, kompatybilnego wzorca Debiana.
Skrypt stosuje restrykcyjny profil, więc konfiguracje osłabiające wymaganą
ochronę zostaną odrzucone. Nie obchodź tej walidacji dla udanego buildu.

## 2. Kontrola przed budową

Na non-root, odizolowanym Debianie 13 (co najmniej 25 GiB wolnego miejsca, bez
sekretów i dostępu do produkcji) zapewnij standardowe narzędzia kompilacyjne:
`git`, `build-essential`, `bc`, `bison`, `flex`, `libssl-dev`,
`libelf-dev`, `libncurses-dev`, `dwarves`, `dpkg-dev`, zależności pakietu
źródłowego i Python 3. Instalowanie tych narzędzi jest osobną czynnością
administratora, nie akcją czatu.

```bash
python3 kernel/build.py check --source /trusted/linux-checkout \
  --commit <approved-40-character-sha> --config /trusted/config \
  --output /isolated-builds/new-build
```

Skrypt sprawdza dokładny, czysty checkout, ścieżki, podstawową strukturę Kbuild
i zachowanie profilu bezpieczeństwa. Nie jest skanerem dowolnych zmian w C ani
dowodem odporności jądra. Zewnętrzny initramfs i wymuszona linia rozruchowa są
odrzucone; domyślne mechanizmy generowania klucza kompilacji nie są wyłączane.
Właściciel musi sprawdzić konfigurację i treść źródeł, zanim pozwoli je wykonać.

## 3. Budowa pakietów

Na dedykowanej instancji nieuprzywilejowanej, bez podłączenia danych hosta
produkcyjnego, bez sieci po etapie dostarczenia zależności oraz z zewnętrznym
limitem przestrzeni i CPU, właściciel może ręcznie zlecić:

```bash
python3 kernel/build.py build --source /trusted/linux-checkout \
  --commit <approved-40-character-sha> --config /trusted/config \
  --output /isolated-builds/new-build --jobs 2 --minutes 45 \
  --confirm-owner-reviewed-source
```

Kopia źródeł pochodzi z przypiętego commitu, nie z dowolnego katalogu.
Skrypt uruchamia `make olddefconfig`, ponownie sprawdza politykę konfiguracji
i uruchamia standardowy cel `bindeb-pkg`. Czas procesu jest ograniczony, liczba
zadań to 1–4; osobny limit dysku/CPU zapewnia operator VM. Wynik może obejmować
pakiety `linux-image-*.deb` i inne pakiety Kbuild. Katalog wyników tworzy się
tylko gdy nie istnieje. `evidence.json` i `SHA256SUMS` potwierdzają SHA
źródła, konfiguracji i artefaktów; nie są podpisem wydawcy ani testem rozruchu.
W przypadku błędu nie powstaje pozytywny raport; log pozostaje do przeglądu.
Nie ma automatycznego deploy, instalacji, modyfikacji bootloadera ani restartu.

## 4. Oddzielny test i wycofanie

Kolejny etap należy przeprowadzić na kopii testowej maszyny ze snapshotem,
sprawdzić pakiety, architekturę, podpisy, konfigurację rozruchową i działanie
sterowników. Zachowaj poprzednie działające jądro i nośnik ratunkowy.
Gdy test zawiedzie, przywróć snapshot albo wybierz poprzednie podpisane jądro.
Dopiero po zebraniu rzeczywistych dowodów testowych właściciel może rozważyć
odrębne wdrożenie przez istniejącą, autoryzowaną warstwę narzędzi administracyjnych.
Ten moduł nie nadaje żadnych uprawnień i nie jest bezpośrednim narzędziem modelu.

Testy lokalne warstwy preflight: `cd kernel && python3 -m unittest -v`.
