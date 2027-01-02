# Takes

Say it now. Sort it later. A voice-notes app where recording comes first and
filing comes after, for `takes.phonicfactory.com`.

You press one button and talk. The take is on your device before you've finished
talking. If you sign in with a Bluesky account, it's also saved to a private space
in *your* account, written down, and given a title.

- **Deck** is where you talk.
- **Drafts** holds what you haven't dealt with. Continue one, file it privately, or route it.
- **Outbox** shows what's on its way, what failed, and a log of what was sent: shared with a
  person, made into a task, or handed to another app as a copy.

**Live at** [takes.phonicfactory.com](https://takes.phonicfactory.com).

## How it works

```
phone or laptop                       Worker                    elsewhere
IndexedDB: takes, sound, routes  ──▶  /api, /auth  ──▶  the person's account host (spaces)
recorder, outbox, offline app         no takes here ──▶  Antiphony (words), Workers AI (titles)
```

- **The device comes first.** Sound is saved every second while you talk. If the tab
  dies, the next launch puts the take back together.
- **Takes stores no recordings.** Its database holds sealed sign-in sessions. Notes and
  sound live in the person's account, in a [space](https://atproto.com) only they can open.
- **Antiphony keeps a copy** of each take it writes down, until the take is deleted.
- **The likeliest route comes first.** Antiphony also says whether a take has something to do in it, and whether
  it's spoken to somebody. It tells the Worker with a signed event, and the Worker tells
  that person's open screens (`worker/live.ts`).
- **Private isn't encrypted.** An account's host can read what it stores, and the app says so.

| Where | What |
|---|---|
| `shared/` | The contract between app and Worker: record shapes, names, ids |
| `src/lib/` | Recording, playback, levels, and setting words by voice (`cadence.ts`) |
| `src/store/` | This device's takes and routes (`db.ts`), keeping them level with an account (`sync.ts`), and sending (`dispatch.ts`) |
| `src/demo/` | `/?demo=1`: every state over made-up takes, without an account. Nothing in it is saved or sent |
| `src/ui/`, `src/theme/` | Screens. Every colour, font and border is a variable in `field-deck.css` |
| `worker/` | Routes (`app.ts`), the vault, sharing, and transcription |
| `lexicons/` | Record and space types. Drafts, not published yet |
| `docs/decisions.md` | What was decided and why, including where the first spec was wrong |

## Working on it

Node 26 and npm 12 (`.nvmrc`, `package.json`).

```bash
npm install
```

```bash
npm run dev
```

That's enough to record, play, file and make tasks. To sign in locally, put a `SESSION_SECRET` in
`.dev.vars`, run the built app on the Worker, and open `http://127.0.0.1:8787` (not
`localhost`, which account hosts refuse):

```bash
npm run build && npm run dev:worker
```

## Testing

`npm run verify` is what CI runs: types, lint, unit tests, and both builds. It needs no
credentials.

`npm run test:browser` drives the built app in Chromium with a pretend microphone: recording,
a tab killed mid-take, continuing, working offline, undo, retry, sharing, and a second device. It needs Playwright.

`worker/conformance.test.ts` runs the Worker against the **real reference account host**. It's a
large install, so it's skipped unless you point at one:

```bash
mkdir -p /tmp/devenv && cd /tmp/devenv && npm init -y && npm install @atproto/dev-env && npm install-scripts approve better-sqlite3 && npm rebuild better-sqlite3
```

```bash
DEV_ENV_PATH=/tmp/devenv/node_modules/@atproto/dev-env npx vitest run worker/conformance.test.ts
```

## Deploying

Merging to `main` deploys, once CI is green (`.github/workflows/deploy.yml`). The workflow then
checks that the live site is the new build. To go back: `npx wrangler rollback`.

It needs two settings in this repo, under Settings > Secrets and variables > Actions:

- the secret `CLOUDFLARE_API_TOKEN`, made from Cloudflare's "Edit Cloudflare Workers" template,
  with D1: Edit added
- the variable `CLOUDFLARE_ACCOUNT_ID`

Everything below is already done. To start again in another account, in this order:

1. Create the D1 database and put its id in `wrangler.jsonc`:
   `npx wrangler d1 create takes`
2. Set `SESSION_SECRET`: `openssl rand -base64 32 | npx wrangler secret put SESSION_SECRET`
3. Make a service key and save it without printing it:
   `node scripts/new-key.mjs | npx wrangler secret put ANTIPHONY_SERVICE_AUTH_KEY`. Its public half appears at `/.well-known/did.json`.
4. The same again, separately, for `OAUTH_PRIVATE_KEY`. Without it, sign-ins end much sooner.
5. Add `did:web:takes.phonicfactory.com` to Antiphony's `ANTIPHONY_ALLOWED_APP_DIDS`.
   Takes registers itself on its first call.

Without step 3 or 5 everything works except the words, and the app says so.

## License

MIT
