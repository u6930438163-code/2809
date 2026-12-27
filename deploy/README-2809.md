# Usługi 2809 dla Linux z systemd

Szablony są opcjonalne. Ich zapis w repozytorium nie uruchamia usług. Użyj dedykowanego hosta z Node.js 24 w systemowej ścieżce i administracyjnie zarządzaną kopią kodu w /opt/2809. Procesy działają jako użytkownicy dynamiczni. Pliki kodu muszą być dla nich czytelne i niezapisywalne. Konfigurację przechowuj poza Git w /etc/2809 z uprawnieniami 0700 i plikami 0600 należącymi do roota.

- bridge-2809.service uruchamia binarne API na 127.0.0.1. W bridge.env ustaw BRIDGE_KEY (osobny losowy sekret minimum 32 znaki) i PORT. Dla operacji push/pull podaj również BRIDGE_PEER (ustalony adres HTTPS albo lokalny HTTP) i BRIDGE_PEER_KEY. Dane pozostają w /var/lib/bridge-2809. Zaplanuj monitorowanie miejsca i retencję. Klient MCP uruchamia proces stdio zgodnie z Bridge-2809-v3.md i może wznowić pracę po ponownym połączeniu. Samo API nie rejestruje narzędzi w ChatGPT.
- relay-2809.service jest osobnym agentem tekstowym. W relay.env ustaw RELAY_AGENT_TOKEN, CF_EDGE_MCP_TOKEN, VLLM_BASE_URL (domyślnie http://127.0.0.1:8100) i opcjonalnie VLLM_API_KEY. Użyj oddzielnych sekretów zgodnych z Workerem. Sprawdź najpierw lokalną inferencję poleceniem node --env-file=/etc/2809/relay.env scripts/relay-vllm.mjs --check z katalogu /opt/2809. Przed przełączeniem wyłącz poprzedni poller podglądu, aby dwa modele nie rywalizowały o tę samą kolejkę. Izolacja urządzeń ogranicza bezpośrednią diagnostykę GPU. Sam serwer vLLM musi działać niezależnie.

Po skonfigurowaniu zainstaluj tylko potrzebną jednostkę z katalogu deploy. Przykład dla API binarnego:

```bash
sudo install -m 0644 deploy/bridge-2809.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now bridge-2809.service
sudo systemctl status bridge-2809.service
```

Dla gotowego agenta tekstowego zastąp nazwę jednostki przez relay-2809.service. Sprawdź status i rzeczywistą odpowiedź modelu przez MCP. Aby zatrzymać i wyłączyć wybraną usługę, użyj systemctl disable --now z jej nazwą. Zatrzymanie nie usuwa danych API. Po utracie łączności ponów transfer z tym samym identyfikatorem obiektu. Nie ma autonomicznej rozmowy modeli ani automatycznego wysyłania plików.
