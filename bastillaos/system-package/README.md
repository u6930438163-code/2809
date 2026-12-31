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
32+ character operator secret. The private loopback browser login requires the owner-configured operator token,
a fresh one-time text challenge and the additional fixed code 2809; direct AI CLI access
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

Use the installed local administrator helper (no root access from chat):

```bash
sudo bastillaos-setup
# Optional: choose this instead on an initial unconfigured installation:
sudo bastillaos-setup --with-mcp
# Once the owner is ready, explicitly activate:
sudo bastillaos-setup --enable
```

The first invocation exclusively creates a root-owned 0600 configuration in
a root-owned 0700 directory, generates a random 64-hex-character operator
credential, and leaves the service stopped. `--with-mcp` additionally creates
a distinct random local MCP credential; otherwise MCP is disabled. Neither
option creates model credentials, agents, OpenAI billing or external
connections. Existing configuration is never rewritten, including malformed
or insecure files. Review such a file locally rather than running reset.
`--enable` activates only the native local systemd service, checks that the
actual non-root process listens solely on 127.0.0.1:3000, anonymously rejects
access and accepts the authenticated frontend. Failed newly initiated
activation is rolled back and checked; a failed rollback is explicitly reported.
A previously active service is not stopped by a read/verification failure.
Existing custom systemd overrides require manual owner review before activation. No credential appears in setup stdout or logs.

In your own private local terminal, retrieve the operator credential with
`sudoedit /etc/bastillaos/system.env`; do not share screenshots or paste it into
chat. Enter the operator token into the private browser login. Keep the account password distinct.
If you chose to enable MCP initially, its separate token is in the same
protected file for authorized local MCP clients. For an existing installation,
add a distinct token manually using the owner-only file and explicitly
configure MCP; setup deliberately refuses to overwrite an existing secret.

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


### Private browser login

Open the local panel URL; a browser navigation without a session redirects to
`/login`. The real operator token is always required. The additional fixed
code `2809` is user-chosen and is **not a security factor**. Six types of
accessible textual challenges rotate without type repeats within a pre-login
session; a challenge expires in two minutes and is consumed on every submitted
attempt (including incorrect data). A new pre-login session is needed after
all types have been used. Attempts and pending challenges are bounded. This is
a basic local challenge, not claimed browser bot detection or MFA.
Authentication uses a bounded HttpOnly, SameSite=Strict session; it expires
after eight hours and can be ended by opening `/login` and choosing Wyloguj.
The app stays loopback-only. Existing authorized machine calls with an
explicit local `X-SVL-Native-Token` header and the separate MCP/AI credentials
remain supported; browser-originated operator-header shortcuts are rejected.
Do not expose the login or service to the public internet.
