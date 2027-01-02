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
merging would be machinery for a rare case. Parts and receipts are the exception: they're only ever added, so
both devices' are kept.

**Status is on the route, not the take.** A take going to two people has two edges, and each is queued, sent or
failed by itself. An edge only changes from a status that allows it, in the same transaction that checks it, so Undo
and the sender can't both win. A receipt is written in the same step as `sent`.

**Takes sends by itself.** The request named Switchboard as the dispatcher, but Switchboard is the phone service.
`src/store/dispatch.ts` does it, under the same lock as sync, so two tabs never send the same edge.

**Two kinds of route.** Sharing with a person goes by itself: 4 seconds to undo, then it waits for a connection, the
upload and the words. A task or a copy is `staged` until you tap it in Outbox, because browsers only open the
clipboard and share sheet from a tap. Both kinds of tap-to-finish route are done once handed over. What happens in the
other app is out of sight.

**A send that was cut off goes again.** The app can die between sending and hearing back. That's safe for sharing,
because sharing twice leaves one copy. A new destination that isn't like that must handle it before it's added.

**Drafts and Outbox are one page** (`src/ui/Shelf.tsx`): a stack of takes with the first one open, then a closed section.
Each passes only its words, the line under the title, and what you can do. The bar says "Account", with a mark only when
saving needs you; how saving is going is on the account page.

**Edges stay on the device that made them; receipts travel.** Otherwise two devices could both send. Another device
says "Being sent from another device", and shows the receipt when it's gone. Removing a receipt clears it from that
device's log and nowhere else.

**Filing calls back anything still waiting to leave.** Filed means private, so nothing may go out afterwards. A take
sent before it was filed says "Sent before". Filed takes are still saved to the person's own account, and written down by Antiphony,
like any other.

**A model only chooses the order of the buttons.** Antiphony's `intent` questions give two likelihoods for each part, and
`likeliest` in `src/lib/words.ts` turns them into an order. It sends nothing. With no answer, or an unsure one, the order comes from
the words, as it did before. Nothing moves once somebody has touched the buttons. The answer stays on the device and isn't in the
note: it's a guess about a moment, and another device can ask for it again.

**News is a hint.** Antiphony sends signed events to `/hooks/antiphony`, and `receiveWebhook` from its package decides which to
believe. One only makes open screens read again, and the message to them is the word "changed".
If it's lost, the screen has already read once when it opened and reads once more five seconds later. Antiphony's other events are
accepted and ignored, including its hourly request to recheck a space.

**Continue adds a part.** Each part has its own sound, upload and words, and they're shown and played as one. Joining
the files would mean decoding them, and would risk the first recording to add the second.

**Mark replaces fast-forward and the pencil.** While you talk you can only do one useful thing: say "this
bit matters". Marks colour the words that were said just before.

**No live words.** Nothing we have transcribes as you speak. The screen reacts to your voice, and words
come after you stop.

**Word times are never guessed.** Without them, a whole sentence is set and highlighted as one.

**30 minutes at most** for one recording, because Antiphony takes up to 25 MB. A take can be continued to an hour.

**Sharing is a copy.** Later edits aren't sent until you share again. Takes can't message anyone, so you
send the link, from the Sent log. Stopping sharing closes the door but can't take back what someone saved.

**Files in this repo, not packages.** The theme and the halftone strip stay here until a second app wants them.

## Not built

- **Public links and groups** as places to send a take.
- **Kinship and Vox Pop.** Neither can receive one. When one can, add it to `DestinationSchema`, `dispatch.ts` and
  `RouteChips.tsx`. Edges, retry and the log need no change.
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

**Capitals are for places.** DRAFTS and OUTBOX are set in capitals. A take's title is somebody's own words, so it's set
as they are. It also lets a title travel between a card and its page without changing letters on the way
(`src/lib/morph.ts`). Only opening and closing a take moves like that. Tabs are side by side, so nothing is opened.
