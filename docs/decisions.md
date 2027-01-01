# Decisions

What the first spec said, what turned out to be true, and what was chosen. Newest facts win: if the
code disagrees with this page, fix the page.

## Where the spec was wrong

| The spec said | What's true | So Takes |
|---|---|---|
| Spaces are end-to-end encrypted | They control access. The account's host can read what it stores | Says "private", never "encrypted", and says who can read a take |
| Share one recording out of the vault | Reading is all or nothing for a space | Copies the take into a space of its own, for the people you pick |
| Switchboard routes notes between apps | It's the phone service: caller identity and call screening | Doesn't use it |
| Bouncer guards the vault | It decides who may enter spaces that name it. A personal or member space needs no broker | Doesn't use it |
| Kinship and Vox Pop receive notes | Kinship is a contacts app, and its talk log is sealed on the phone. Vox Pop collects replies from an audience. Neither has a way in for a voice note | Leaves both as later routes |
| Antiphony cleans audio with an "RNN" model | Right: RNNoise, as ffmpeg's `arnndn`, for the standard class. Premium is ElevenLabs voice isolation | Doesn't denoise. You hear what you said |
| Whisper for free users | Right: Whisper large-v3-turbo on Workers AI for the standard class. Premium is ElevenLabs Scribe | Always asks for standard |

## What Takes does

**Record before signing in.** A take belongs to nobody until someone signs in, and then to them. Takes
of one account are never shown to or synced with another on the same device.

**The device is the source of truth for sound.** Nothing is deleted locally because it's missing from
the account. Only an explicit marker deletes. The cost is that a take deleted by another tool comes back.

**A deleted take leaves an empty marker** in its owner's vault, so their other devices find out. It holds
a date and nothing else.

**The newest edit wins**, by the clock of the device that made it. Two people never edit one take, so
merging would be machinery for a rare case.

**Mark replaces fast-forward and the pencil.** While you talk you can only do one useful thing: say "this
bit matters". Marks colour the words that were said just before.

**No live words.** Nothing we have transcribes as you speak. The screen reacts to your voice, and words
come after you stop.

**Word times are never guessed.** Without them, a whole sentence is set and highlighted as one.

**30 minutes at most**, because Antiphony takes up to 25 MB.

**Sharing is a copy.** Later edits aren't sent until you share again. Takes can't message anyone, so you
send the link. Stopping sharing closes the door but can't take back what someone saved.

**Files in this repo, not packages.** The theme and the halftone strip stay here until a second app wants them.

## Not built

- **Public links, groups, Kinship, Vox Pop** as places to send a take.
- **Telling someone they've been sent a take.** They need the link.
- **Recording with the screen locked.** iPhones stop a web app's microphone. The take up to then is kept
  and marked "Cut short". A native app fixes this.

## The mobile app that keeps things off the internet

The app already treats syncing as optional: a take with no `owner` never leaves the device. A native app
can make that a choice per take, or for everything. What it needs that the web app can't give:

1. A local transcriber, because today words only come from Antiphony. `Transcriber` in
   `worker/transcriber.ts` shows how little it has to do.
2. A take that stays local even while signed in. That's one more field beside `owner`, checked at the top
   of `push` in `src/store/sync.ts`.
3. Recording in the background.

`src/store/take.ts`, `src/store/sync.ts`, `src/lib/cadence.ts` and `shared/` have no browser code in them, so
they can move across as they are. `db.ts` is IndexedDB, and would be replaced.
