# SVL System Debian package

This directory builds the local SVL System panel as
`bastillaos-system_<version>_amd64.deb` for the Debian amd64 ISO target.
The build consumes the repository's existing `dist/` and `node_modules/`; it does
not build the frontend. It fails early if either is missing.

```sh
./bastillaos/system-package/build-package.sh
./bastillaos/system-package/test-package.sh
```

`build-package.sh` follows the `build-iso.sh` contract: it consumes the
repository's already-generated `dist/` and
`bastillaos/build/server.mjs` (from `npm run build:server`), validates
production runtime dependencies and the resulting `.deb`, and writes exactly
one package to `OUTPUT_DIR`. The default is `bastillaos/build`. For example:

```sh
OUTPUT_DIR="$HOME/debs" ./bastillaos/system-package/build-package.sh
```

The native service runs as the dedicated unprivileged Linux account
`bastilla-system`, with no sudo membership, capability grants, or autonomous
root privileges. It listens only on 127.0.0.1:3000 and requires a distinct
32+ character operator secret. The browser's native HTTP Basic prompt accepts
username `bastilla` and that owner-configured secret; direct AI CLI access
uses its own scoped `SVL_AI_ACCESS_TOKEN`. The user-owned original GUI and
application routes remain. State resides in /var/lib/bastillaos/system and
the launcher copies only absent packaged defaults, preserving existing data.
The package does not create, connect, or start other agent identities. Root
requests are refused in native mode; any root operation belongs in the
owner-controlled terminal, never the chat.

The service is opt-in and disabled on a fresh install: configure the
root-owned system.env before starting it, including a unique random
SVL_OPERATOR_TOKEN. Do not copy tokens into Git. Before updating a previous
root-run installation, stop the old service and make an owner-controlled
verified backup of its state; migrate ownership of only the reviewed state
directory. Do not recursively change unrelated host ownership.

```bash
sudo install -d -m 0700 /etc/bastillaos
sudoedit /etc/bastillaos/system.env
# enter an owner-generated SVL_OPERATOR_TOKEN (32+ random chars)
sudo chmod 0600 /etc/bastillaos/system.env
sudo systemctl daemon-reload
sudo systemctl enable --now bastillaos-system.service
sudo systemctl status bastillaos-system.service
```

Open http://127.0.0.1:3000 in the installed desktop browser. This initial native
package deliberately disables all remote model calls and other-agent
connections on boot; the current local deterministic algorithm is not a
model-inference claim. A dedicated sole Bastilla Mitek model integration must
be configured and tested separately. No Ollama service or paid API is started.

Optional API credentials belong in `/etc/bastillaos/system.env`, owned by root
and not writable by the desktop user.
Executable code and the generated frontend live under
`/usr/lib/bastillaos/system`. No desktop launcher is included; KDE launcher
integration belongs to the separate branding package.
