#!/bin/sh
set -eu

PACKAGE_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO_ROOT=$(CDPATH= cd -- "$PACKAGE_DIR/../.." && pwd)
WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/bastillaos-isolated-package.XXXXXXXX")
# Do not extract beneath the source checkout: Node would resolve omitted runtime
# packages from the ancestor development node_modules, masking a broken DEB.
case "$(realpath "$WORK_DIR")/" in "$(realpath "$REPO_ROOT")/"*) echo "test-package: isolated directory must be outside source checkout" >&2; exit 1 ;; esac
SERVER_PID=
cleanup() {
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT HUP INT TERM
mkdir -p "$WORK_DIR/out" "$WORK_DIR/build"

if [ ! -d "$REPO_ROOT/node_modules" ]; then
  echo "test-package: node_modules/ is missing; run npm ci first." >&2
  exit 1
fi
if [ -z "${SERVER_BUNDLE:-}" ]; then
  [ -x "$REPO_ROOT/node_modules/.bin/esbuild" ] || {
    echo "test-package: esbuild is missing; run npm ci or set SERVER_BUNDLE." >&2
    exit 1
  }
  "$REPO_ROOT/node_modules/.bin/esbuild" "$REPO_ROOT/server.ts" \
    --bundle --platform=node --format=esm --packages=external --target=node20 \
    --outfile="$WORK_DIR/build/server.mjs"
  SERVER_BUNDLE="$WORK_DIR/build/server.mjs"
fi
SERVER_BUNDLE="$SERVER_BUNDLE" OUTPUT_DIR="$WORK_DIR/out" \
  "$PACKAGE_DIR/build-package.sh"
DEB="$WORK_DIR/out/bastillaos-system_1.1.5_amd64.deb"
[ -f "$DEB" ] || { echo "test-package: package was not built." >&2; exit 1; }

PACKAGE_INFO=$(dpkg-deb -f "$DEB")
printf '%s\n' "$PACKAGE_INFO" | grep -q '^Package: bastillaos-system$'
printf '%s\n' "$PACKAGE_INFO" | grep -q '^Architecture: amd64$'
printf '%s\n' "$PACKAGE_INFO" | grep -q 'nodejs (>= 20)'
printf '%s\n' "$PACKAGE_INFO" | grep -q 'git'
printf '%s\n' "$PACKAGE_INFO" | grep -q 'tar'

mkdir -p "$WORK_DIR/unpacked"
dpkg-deb -x "$DEB" "$WORK_DIR/unpacked"
ROOT="$WORK_DIR/unpacked"
for required in \
  usr/lib/bastillaos/system/server.mjs \
  usr/lib/bastillaos/system/dist/index.html \
  usr/lib/bastillaos/system/node_modules/express/package.json \
  usr/lib/bastillaos/system/node_modules/vite/package.json \
  usr/lib/bastillaos/system/node_modules/@google/genai/package.json \
  usr/lib/bastillaos/system/node_modules/@modelcontextprotocol/sdk/package.json \
  usr/lib/bastillaos/system/node_modules/zod/package.json \
  usr/lib/bastillaos/system/node_modules/fflate/package.json \
  usr/libexec/bastillaos/system-service \
  usr/lib/systemd/system/bastillaos-system.service \
  usr/lib/bastillaos/without_nlp/engine.py \
  usr/bin/without-nlp \
  usr/bin/svl-ai \
  usr/bin/bastillaos-setup \
  usr/share/bastillaos/system-defaults/apps/without_nlp/engine.py \
  usr/share/bastillaos/system-defaults/svl_kernel.py \
  usr/share/bastillaos/system-defaults/apps/matrix-telemetry/app.json \
  usr/share/bastillaos/system-defaults/src/App.tsx \
  usr/share/bastillaos/system-defaults/bastillaos/system-package/build-package.sh \
  usr/share/bastillaos/system-defaults/server.ts \
  usr/share/bastillaos/system-defaults/package.json \
  usr/share/bastillaos/system-defaults/package-lock.json \
  usr/share/bastillaos/system-defaults/index.html \
  usr/share/bastillaos/system-defaults/README.md \
  usr/share/bastillaos/system-defaults/.github/workflows/build-bastillaos.yml \
  usr/share/bastillaos/system-defaults/.gitignore; do
  [ -f "$ROOT/$required" ] || { echo "test-package: missing $required" >&2; exit 1; }
done

DEFAULTS="$ROOT/usr/share/bastillaos/system-defaults"
[ -x "$ROOT/usr/bin/without-nlp" ]
[ -x "$ROOT/usr/bin/svl-ai" ]
[ -x "$ROOT/usr/bin/bastillaos-setup" ]
"$ROOT/usr/bin/bastillaos-setup" --help | grep -q -- "--with-mcp"
node "$ROOT/usr/bin/svl-ai" --help | grep -q 'svl-ai vision'
grep -q '/usr/lib/bastillaos/without_nlp/engine.py' "$ROOT/usr/bin/without-nlp"
WITHOUT_NLP_OUT=$(python3 -I "$ROOT/usr/lib/bastillaos/without_nlp/engine.py" --omega 2 --t 0.5 'Zażółć 🚀')
printf '%s\n' "$WITHOUT_NLP_OUT" | python3 -c '
import json, sys
d = json.load(sys.stdin)
assert d["decoded_text"] == "Zażółć 🚀", d["decoded_text"]
assert d["error_rate"] == 0.0 and d["fundamental_omega"] == 2.0 and d["harmonics"]
'
python3 -I "$ROOT/usr/lib/bastillaos/without_nlp/engine.py" --status | grep -q '"ACTIVE_PURE_MATH"'
! find "$DEFAULTS" \( -path '*/windows-update-agent/*' -o -name 'WindowsUpdateView.tsx' -o -name 'BastillaWindowsUpdateAgent.ps1' \) | grep -q .
! find "$DEFAULTS" \( -type d \( -name .git -o -name node_modules -o -name dist -o -name build \) \
  -o -type f \( -name '.env*' -o -name '.github_credentials.json' -o -name 'svl_datastore.json' \) \) | grep -q .
grep -q '^exports/svl_datastore.json$' "$DEFAULTS/.gitignore"
! grep -q 'package-lock.json' "$DEFAULTS/.gitignore"
SERVICE="$ROOT/usr/lib/systemd/system/bastillaos-system.service"
grep -q '^User=bastilla-system$' "$SERVICE"
grep -q '^Group=bastilla-system$' "$SERVICE"
grep -q '^WorkingDirectory=/var/lib/bastillaos/system$' "$SERVICE"
grep -q '^Environment=NODE_ENV=production$' "$SERVICE"
grep -q '^Environment=HOST=127.0.0.1$' "$SERVICE"
grep -q '^Environment=PORT=3000$' "$SERVICE"
grep -q '^EnvironmentFile=/etc/bastillaos/system.env$' "$SERVICE"
grep -q '^StateDirectory=bastillaos/system$' "$SERVICE"
awk '
  /^EnvironmentFile=/ { environment_file = NR }
  /^Environment=HOST=127\.0\.0\.1$/ { loopback_host = NR }
  END { exit !(environment_file && loopback_host && environment_file < loopback_host) }
' "$SERVICE"
grep -q '^NoNewPrivileges=true$' "$SERVICE"
grep -q '^ProtectHome=true$' "$SERVICE"
grep -q '^ProtectSystem=strict$' "$SERVICE"
! grep -q '^ReadWritePaths=' "$SERVICE"
! grep -q 'restart bastillaos-system.service\|agent-accounts provision' "$PACKAGE_DIR/debian/postinst"
grep -q '^After=network.target$' "$SERVICE"
grep -q '^Restart=on-failure$' "$SERVICE"
test -x "$ROOT/usr/libexec/bastillaos/system-service"
! find "$ROOT" \( -type d -name .git -o -type f \( -name '.env*' -o -name '.github_credentials.json' -o -name svl_datastore.json \) \) | grep -q .
! find "$ROOT" -type f -name '*.desktop' | grep -q .
! find "$ROOT" -type f -perm /002 | grep -q .
! find "$ROOT/usr/lib/bastillaos/system/node_modules" -maxdepth 1 -type d \
  \( -name react -o -name three -o -name typescript \) | grep -q .
! find "$ROOT/usr/lib/bastillaos/system/node_modules" -type d -name '*-musl' | grep -q .

RUNTIME="$ROOT/usr/lib/bastillaos/system"
STATE="$WORK_DIR/state"
mkdir -p "$STATE/exports" "$STATE/apps"
printf '%s\n' 'user datastore must persist' > "$STATE/exports/svl_datastore.json"
printf '%s\n' 'user-owned app' > "$STATE/apps/custom-app.txt"
BASTILLAOS_DEFAULTS_DIR="$DEFAULTS" \
BASTILLAOS_RUNTIME_DIR="$RUNTIME" \
BASTILLAOS_STATE_DIR="$STATE" \
BASTILLAOS_SKIP_EXEC=1 \
  "$ROOT/usr/libexec/bastillaos/system-service"
grep -q 'user datastore must persist' "$STATE/exports/svl_datastore.json"
grep -q 'user-owned app' "$STATE/apps/custom-app.txt"
[ -f "$STATE/apps/matrix-telemetry/app.json" ]
[ -f "$STATE/svl_kernel.py" ]
[ -L "$STATE/dist" ]
printf '%s\n' 'new package default' > "$DEFAULTS/exports/new-default.txt"
printf '%s\n' 'updated shipped datastore' > "$DEFAULTS/exports/svl_datastore.json"
BASTILLAOS_DEFAULTS_DIR="$DEFAULTS" \
BASTILLAOS_RUNTIME_DIR="$RUNTIME" \
BASTILLAOS_STATE_DIR="$STATE" \
BASTILLAOS_SKIP_EXEC=1 \
  "$ROOT/usr/libexec/bastillaos/system-service"
grep -q 'user datastore must persist' "$STATE/exports/svl_datastore.json"
[ -f "$STATE/exports/new-default.txt" ]
[ -w "$STATE/exports/svl_datastore.json" ]

PORT=42117
OPERATOR_TOKEN=$(node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))')
export OPERATOR_TOKEN
MCP_AUTH_TOKEN=$(node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))')
export MCP_AUTH_TOKEN
export MCP_ENABLED=true MCP_NAMED_REPORTS_ENABLED=false MCP_TEXT_CHAT_ENABLED=false
NODE_ENV=production HOST=127.0.0.1 PORT="$PORT" LLM_PROVIDERS=none CHAT_LOCAL_FALLBACK=off SVL_LEGACY_AGENTS_ENABLED=false GEMINI_API_KEY= VLLM_BASE_URL= BASTILLA_VLLM_ENABLED=false EBON_HAWK_28_MCP_URL= EBON_HAWK_28_MCP_TOKEN= SVL_OPERATOR_TOKEN="$OPERATOR_TOKEN" \
SVL_AI_ACCESS_TOKEN="ci-ephemeral-ai-test-token-32-plus-fixture" SVL_MEMORY_DIR="$WORK_DIR/ai-memory" \
BASTILLAOS_DEFAULTS_DIR="$DEFAULTS" \
BASTILLAOS_RUNTIME_DIR="$RUNTIME" \
BASTILLAOS_STATE_DIR="$STATE" \
  "$ROOT/usr/libexec/bastillaos/system-service" > "$WORK_DIR/server.log" 2>&1 &
SERVER_PID=$!
READY=0
attempt=0
while [ "$attempt" -lt 30 ]; do
  if node -e "fetch('http://127.0.0.1:$PORT/',{headers:{'x-svl-native-token':process.env.OPERATOR_TOKEN}}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
    READY=1
    break
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    cat "$WORK_DIR/server.log" >&2
    echo "test-package: production server exited before becoming ready." >&2
    exit 1
  fi
  attempt=$((attempt + 1))
  sleep 1
done
[ "$READY" -eq 1 ] || { cat "$WORK_DIR/server.log" >&2; echo "test-package: server did not become ready." >&2; exit 1; }
node "$REPO_ROOT/tests/native-login-package-smoke.mjs" "http://127.0.0.1:$PORT"
# Verify production AI API refuses anonymous users and the CLI can access the same backend.
SVL_AI_API_URL="http://127.0.0.1:$PORT" SVL_AI_ACCESS_TOKEN="ci-ephemeral-ai-test-token-32-plus-fixture" \
  node "$ROOT/usr/bin/svl-ai" status | grep -q '"persistent": true'
SVL_AI_API_URL="http://127.0.0.1:$PORT" SVL_AI_ACCESS_TOKEN="ci-ephemeral-ai-test-token-32-plus-fixture" \
  node "$ROOT/usr/bin/svl-ai" remember global "SVL deployment memory smoke test" | grep -q '"success": true'
SVL_AI_API_URL="http://127.0.0.1:$PORT" SVL_AI_ACCESS_TOKEN="ci-ephemeral-ai-test-token-32-plus-fixture" \
  node "$ROOT/usr/bin/svl-ai" recall "deployment memory" | grep -q 'SVL deployment memory smoke test'
[ -f "$WORK_DIR/ai-memory/ai-memory.json" ]
node -e "fetch('http://127.0.0.1:$PORT/api/ai/runtime/status').then(r => { if(r.status!==401) process.exit(1); }).catch(() => process.exit(1))"

node -e "
(async () => {
  const baseUrl = 'http://127.0.0.1:$PORT';
  const rawFetch = globalThis.fetch;
  if ((await rawFetch(baseUrl+'/')).status!==401) throw new Error('anonymous frontend must be denied');
  if ((await rawFetch(baseUrl+'/api/triad/command',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status!==401) throw new Error('anonymous API must be denied');
  globalThis.fetch=(url,options={})=>rawFetch(url,{...options,headers:{...options.headers,'x-svl-native-token':process.env.OPERATOR_TOKEN}});
  const rpc=(method,params={},token=process.env.MCP_AUTH_TOKEN)=>rawFetch(baseUrl+'/mcp',{method:'POST',headers:{'content-type':'application/json','accept':'application/json, text/event-stream','authorization':'Bearer '+token},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  if((await rpc('ping',{},process.env.OPERATOR_TOKEN)).status!==401)throw new Error('Operator token must not unlock package MCP');
  const init=await rpc('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'packaged-smoke',version:'1'}});
  if(!init.ok||!(await init.json()).result?.serverInfo?.name)throw new Error('Packaged native MCP initialize failed');
  const list=await rpc('tools/list');const names=(await list.json()).result?.tools?.map(t=>t.name)||[];
  if(!list.ok||!names.includes('host_inspect')||!names.includes('named_host_report')||!names.includes('spherical_mcp')||!names.includes('portal_mesh')||names.includes('bastilla_ask'))throw new Error('Packaged MCP scope mismatch');
  const spherical=await rpc('tools/call',{name:'spherical_mcp',arguments:{action:'catalog'}});const sphere=JSON.parse((await spherical.json()).result.content[0].text);
  if(!spherical.ok||!sphere.ok||sphere.executed!==false||sphere.nodes.length!==names.length||!sphere.nodes.every(n=>names.includes(n.name)&&Math.abs(Math.hypot(...n.vector)-1)<1e-8)||!sphere.antisphere.unavailable.some(x=>x.name==='named_host_report'))throw new Error('Packaged native MCP spherical catalog mismatch');
  const pathResponse=await rpc('tools/call',{name:'spherical_mcp',arguments:{action:'route',target:'host_inspect'}});const planned=JSON.parse((await pathResponse.json()).result.content[0].text);
  if(!pathResponse.ok||!planned.ok||planned.executed!==false||planned.path.join('/')!=='spherical_mcp/host_inspect')throw new Error('Packaged native MCP spherical path mismatch');
  const mesh=await rpc('tools/call',{name:'portal_mesh',arguments:{action:'topology'}});const meshBody=JSON.parse((await mesh.json()).result.content[0].text);
  if(!mesh.ok||!meshBody.ok||meshBody.topology.observedNativeNodes!==1||meshBody.topology.observedPersistentPeerSessions!==0||meshBody.topology.certificatePortalPoint!==null||meshBody.candidates.some(x=>x.verified))throw new Error('Packaged native Portal Mesh false topology');
  const meshRoute=await rpc('tools/call',{name:'portal_mesh',arguments:{action:'route',tool:'host_inspect'}});const direct=JSON.parse((await meshRoute.json()).result.content[0].text);
  if(!meshRoute.ok||!direct.ok||direct.executed!==false||direct.route.networkHops!==0||direct.route.roundTripMs!==null)throw new Error('Packaged native Portal Mesh local route mismatch');
  const host=await rpc('tools/call',{name:'host_inspect',arguments:{}});const hostBody=await host.json();const observed=JSON.parse(hostBody.result.content[0].text);
  if(!host.ok||!observed.hostname||observed.cpuCores<1)throw new Error('Packaged native MCP host report failed');

  if ((await fetch(baseUrl+'/api/kernel/command',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({command:'root grant'})})).status!==403) throw new Error('root grant must be blocked');
  if ((await fetch(baseUrl+'/api/triad/agent-messages')).status!==403) throw new Error('external agent bus must be disabled');
  const statusResponse = await fetch(baseUrl + '/api/ai/status');
  const status = await statusResponse.json();
  if (!statusResponse.ok || status.agent!=='Bastilla Mitek' || status.enabled!==false || status.connection!=='not-configured' || status.historicalAgentsEnabled!==false || status.chatProtocol!=='/api/bastilla/chat') throw new Error('Bastilla status must reflect missing model credentials, not legacy fallback.');
  const modelStatus=await fetch(baseUrl+'/api/bastilla/model-status');
  if(!modelStatus.ok|| (await modelStatus.json()).configured!==false)throw new Error('Bastilla model status must be unconfigured');
  for(const route of ['/api/kernel/agent','/api/terminal/generate-script']){
    const response=await fetch(baseUrl+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({prompt:'free text must remain disabled'})});
    if(response.status!==410)throw new Error(route+' must return HTTP 410');
  }
  for(const route of ['/api/triad/command','/api/astyria/mission','/api/triad/message']){
    const response=await fetch(baseUrl+route,{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
    if(response.status!==403)throw new Error(route+' must be inactive in native single-agent mode');
  }
  const agentStatus=await fetch(baseUrl+'/api/original-agents/status');
  const agents=await agentStatus.json();if(!agentStatus.ok||!agents.agents.every(a=>a.state==='DISABLED'))throw new Error('Legacy agents must be disconnected');
  const chat=(message,agent='Bastilla Mitek')=>fetch(baseUrl+'/api/bastilla/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({message,agent})});
  if((await chat(' ')).status!==400||(await chat('test','Astyria')).status!==400)throw new Error('Chat must reject malformed requests and non-Bastilla agent');
  if((await chat('Test komunikacji')).status!==503)throw new Error('Unconfigured model must not generate a substitute');
  const question='Pokaż szczegółowy raport telemetrii ebon_hawk_28';
  const resultResponse=await chat(question);const result=await resultResponse.json();
  if(!resultResponse.ok||result.evidence?.inference!==false||result.evidence?.provider!=='verified-report'||!result.reply.includes('ebon_hawk_28'))throw new Error('Named report must be real and independent of inference');
  if(!result.state?.store?.chat_history?.some(m=>m.agent==='Mateusz Mitek'&&m.tekst===question)||!result.state?.store?.chat_history?.some(m=>m.agent==='Bastilla Mitek'&&m.tekst===result.reply))throw new Error('Report transcript must persist both sides');

  const createPythonResponse = await fetch(baseUrl + '/api/apps/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'smoke-python', type: 'python-microservice' }),
  });
  if (!createPythonResponse.ok) {
    throw new Error('Python application fixture could not be created');
  }

  try {
    const pythonPreviewResponse = await fetch(baseUrl + '/api/apps/preview/smoke-python/');
    const pythonPreview = await pythonPreviewResponse.text();
    if (!pythonPreviewResponse.ok || !pythonPreview.includes('Mikroserwis Python')) {
      throw new Error('Python application preview did not load its HTML entrypoint');
    }
  } finally {
    await fetch(baseUrl + '/api/apps/smoke-python', { method: 'DELETE' });
  }

  const assetResponse = await fetch(baseUrl + '/api/apps/preview/matrix-telemetry/index.html');
  const assetHtml = await assetResponse.text();
  if (!assetResponse.ok || !assetHtml.includes('ASTYRIA QUANTUM TELEMETRY')) {
    throw new Error('application preview asset route did not serve the app file');
  }

  const launchResponse = await fetch(baseUrl + '/api/apps/matrix-telemetry/launch', { method: 'POST' });
  const launch = await launchResponse.json();
  if (
    !launchResponse.ok ||
    launch.success !== true ||
    launch.status !== 'running' ||
    launch.previewUrl !== '/api/apps/preview/matrix-telemetry/'
  ) {
    throw new Error('application launch endpoint did not return a working preview');
  }

  const missingLaunchResponse = await fetch(baseUrl + '/api/apps/not-installed/launch', { method: 'POST' });
  if (missingLaunchResponse.status !== 404) {
    throw new Error('launch endpoint must report missing applications');
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"
kill "$SERVER_PID"
wait "$SERVER_PID" 2>/dev/null || true
SERVER_PID=

echo "Package build and contents test passed."
