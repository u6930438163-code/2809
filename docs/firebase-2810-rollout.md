# Bastilla Mitek — Firebase 2810 rollout (Spark)
Project: `gen-lang-client-0695096289`. Target is the existing project, not a new account. No Blaze upgrade or paid services are authorized.

## Safety and verification gates

- This branch prepares Firebase Hosting, but deliberately does **not** deploy or enable cloud resources. Firebase Console authorization and the existing database ID/edition must be verified first. Do not copy a service account, operator token, or API secret to a VITE variable or repository.
- Review existing Firebase Hosting release and Spark quotas, current Authentication providers/authorized domains, actual Firestore database ID and edition, and existing Remote Config template before modifying any remote settings.
- Full web app uses the existing cross-origin API implementation introduced on main; verify its configured Worker and exact origins. Set the Cloudflare Worker `CLOUDFLARE_ALLOWED_ORIGINS` to append exactly `https://gen-lang-client-0695096289.web.app` and `https://gen-lang-client-0695096289.firebaseapp.com` to the existing list, never wildcard. Preserve existing origins and secrets. Test preflight, login and proxied requests against the real Worker.
- Firebase build staging permits only flat hashed runtime assets and explicitly listed PWA files. It excludes AI Studio uploads, unbundled src assets, PDFs, logs and source maps. Some previously uploaded media may therefore be unavailable on this host. Auth-protected attachment delivery must be separately designed.
- Operator authentication remains independent of Firebase Auth. Browser API requests use the existing in-memory operator session token. The concurrent main branch includes explicit WebSocket backend routing; verify authenticated PTY end to end before declaring migration complete.
- Firestore uses user-scoped records and live snapshots already present in repo. Do not overwrite or migrate the existing named database. Existing rules tests are text-based; run the emulator/dry-run and cross-user deny tests before any rules release.
- App Check uses an explicit public reCAPTCHA v3 site key. Monitor first, then enable enforcement in the console only after successful login/read/write tests. Never embed a private reCAPTCHA key.
- Performance monitoring defaults off. Enable only after reviewing telemetry and excluding sensitive traces. Remote Config values are public client configuration; the template must be reviewed/merged against the existing template before publishing (no secrets, no access-control flags).
- Realtime Database is not needed just to duplicate Firestore live records; confirm need, instance and rules before creating it. FCM background push requires permission from each device, an app VAPID public key, secure recipient registration and server-side authenticated send, plus revocation support. It is intentionally not claimed active in this branch.
- PWA worker is network-only, with an offline message; it never caches private content. SVG manifest icon is included; add verified PNG sizes as needed for device compatibility.

## Release steps (authorized Firebase CLI on a writable clone)

1. `npx -y firebase-tools@latest --version`; `npx -y firebase-tools@latest login:list`
2. `npx -y firebase-tools@latest projects:list`; confirm exact project and Spark plan in console.
3. `npx -y firebase-tools@latest apps:list --project gen-lang-client-0695096289` and `npx -y firebase-tools@latest firestore:databases:list --project gen-lang-client-0695096289`. Determine database ID and edition; use verified app SDK config and build environment, not guessed values.
4. Configure Google sign-in authorized domains for the exact hosts in Firebase Console.
5. Check current Remote Config template. Review separate template changes; do **not** publish until user approves.
6. Install locked dependencies, run lint/tests and build:
   ```sh
   bun install --ignore-scripts --frozen-lockfile
   bun run lint
   bun run test
   node --import tsx --test firestore.rules.test.ts
   bun run build
   node scripts/firebase-prepare-hosting.mjs
   ```
7. Verify CORS preflight and API authentication, app config, existing database rules and preview asset allowlist. Only following confirmation, publish **Hosting only**:
   ```sh
   npx -y firebase-tools@latest deploy --only hosting --project gen-lang-client-0695096289
   ```
8. Verify actual live URL, Google authentication, operator authentication, chat, saved records, logout, no access to excluded uploads. Roll back Hosting release if verification fails. Set up GitHub Hosting deployment with workload identity federation or Firebase CLI's GitHub integration only through authorized setup; do not put credentials in the repo.

Live URL after successful deployment: https://gen-lang-client-0695096289.web.app
