# What's in the factory

What each Phonic Factory repo does, where the reusable parts are, and what's been written more than once.
Checked against each repo's main branch on 2027-01-01. It belongs in `phonicfactory/.github`, next to
`FACTORY.md`, so every repo can find it.

## Looking for…

| You need | Use | Where |
|---|---|---|
| Bluesky sign-in on Workers | `atproto-cf-auth/server`, `/client` | npm |
| To check another service's signed call | `atproto-cf-auth/service-auth` | npm |
| Space addresses and permissions | `atproto-cf-auth/spaces` | npm |
| Recording, playback, waveforms, mic levels in React | `antiphony-capture-kit` | npm |
| Transcripts, denoise, trimming, audio storage | Antiphony, through `antiphony-client` | `api.antiphony.dev` |
| Audio record shapes and transcripts | `antiphony-shared` | npm |
| Who may enter a shared space, lists of people | Bouncer, through `bouncer-client` | `bouncer.phonicfactory.com` |
| Phone numbers, caller identity, call screening | Switchboard, through `switchboard-client` | `switchboard.phonicfactory.com` |
| Lint, type-check and test in CI | `verify.yml@v1` | `phonicfactory/.github` |
| To read somebody else's space | **No package yet.** Antiphony's `space-repo.ts` is the best one | see below |

## The repos

| Repo | What it is | Doesn't do |
|---|---|---|
| **antiphony** | Audio service: posts, transcripts, denoise, trimming, waveforms. Reads audio from other people's spaces ("remote posts") | Sign people in. Apps call it, browsers don't |
| **atproto-cf-auth** | Sign-in library for Workers | Anything after sign-in |
| **bouncer** | Who may read or write a space, lists of account ids, and "something changed" pings. Never names or content | Ordinary personal or member spaces, which need no broker |
| **switchboard** | Ties phone numbers to accounts, checks caller identity, screens calls | Route notes or messages between apps |
| **kinship** | Contacts app: rings of closeness, a garden, a talk log. Android | Accept data from other apps |
| **vox-pop** | Ask an audience, collect spoken replies, work through them. Web, mobile, embed | |
| **bardcast** | Game nights turned into an audio show in players' voices | |
| **takes** | Private voice notes | |
| **web** | phonicfactory.com. `src/data.ts` maps which product uses which part | |

### How Antiphony picks its models

| | Standard (Vox Pop's free plan, Takes) | Premium |
|---|---|---|
| Words | Whisper large-v3-turbo on Workers AI | ElevenLabs Scribe |
| Noise | RNNoise (ffmpeg `arnndn`, `apps/audio-rendition`) | ElevenLabs voice isolation |

The app chooses for each request, with `processing.classes`.

## Written more than once

Found by searching each repo. Paths are the copies.

| What | Copies | Move it to |
|---|---|---|
| **Service identity** (`did.json` and its public key from a private key) | bardcast `adapters/atproto/did-document.ts`, switchboard `auth/signing-key.ts`, antiphony `lib/service-key.ts`, takes `worker/did.ts` | `atproto-cf-auth/service-auth`, which already checks these documents but can't make one |
| **Register with Antiphony, then retry** | bardcast `antiphony-gateway.ts`, vox-pop `lib/antiphony-client.ts`, takes `worker/transcriber.ts` | `antiphony-client`, as an option on the client |
| **Reading and writing a person's space** (find or create it, put, list, error names) | bardcast `player-space.ts`, kinship `spaces/sync-engine.ts`, vox-pop `atmosphere-groups/client.ts`, takes `worker/vault.ts` | `atproto-cf-auth/spaces`, which only handles addresses today. Build it on `@atproto/lex-space`, as Kinship does |
| **Reading someone else's space** | antiphony `atproto/space-repo.ts`, takes `worker/sharing.ts` | The same place. Move Antiphony's: it tells failures apart better |
| **Fetching account documents on Workers** (stock resolvers fail there) | atproto-cf-auth `server/edge.ts`, antiphony `atproto/did-document.ts`, takes `worker/sharing.ts` | Export the one atproto-cf-auth already has |
| **Record ids (TIDs)** | antiphony `lib/tid.ts`, kinship `core/src/tid.ts`, vox-pop `lib/reply-creation.ts`, takes `shared/tid.ts` | Small enough to leave. Kinship's is best, because it survives a clock set back |
| **Phone number formatting** | vox-pop `web-auth/lib/phone-format.ts` and `mobile/src/lib/phone.ts`, switchboard `shared` | `switchboard-shared` |

**Alike, but leave them.** Design tokens in antiphony and vox-pop are two different brands. Service caller
allowlists in Bouncer and Switchboard already share their checking code.

## What to do first

Most of this needs no new repo. Two published packages already have the right job:

1. **atproto-cf-auth:** add making a service identity, then space reading and writing. That removes the first,
   third, fourth and fifth rows, and the next product starts with working private storage.
2. **antiphony-client:** add the register-and-retry option.

A new shared repo would be worth it when something fits neither, such as an offline outbox. Takes
(`src/store/sync.ts`) and Vox Pop's mobile app (`src/sync/outbox`) each have one. Takes compares whole
records and Vox Pop queues single writes, so look at both before joining them.

## Keeping this true

An index written by hand goes stale. Two habits would keep this one useful: a "Looking for…" row in the
same pull request that publishes a package, and a check here before writing anything that touches accounts,
spaces, audio or phones.
