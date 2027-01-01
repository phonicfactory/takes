# Takes

Read `README.md` for the layout and `docs/decisions.md` for why. The shared rules are in
`phonicfactory/.github` (`FACTORY.md`, `PHILOSOPHY.md`).

- `npm run verify` before every commit. `npm run test:browser` too, if recording, sync or a screen changed.
  The conformance test too, if `worker/` changed how it talks to an account (README, "Testing").
- **Never lose sound.** It's saved every second, and a take becomes finished in one transaction. Nothing deletes
  local audio except the person, or an explicit deletion marker from their own account.
- Say "private", never "encrypted". No protocol words on screen: account, not DID or PDS.
- Never log a transcript, a title, a token, or another server's error message, which may quote them.
- Record names come from `shared/nsid.ts`. They're permanent once people have data.
- Three surfaces: Deck, Drafts, Outbox. A take is `draft`, `filed` or `routed`. Where it's going is on its edges
  (`src/store/edge.ts`), never on the take.
- **Never send twice.** An edge that's `sent` is finished. Anything that changes edges goes through `db.ts`, which checks
  the status it's changing from.
- Before writing anything about accounts, spaces, audio or phones, look in the
  [factory index](https://github.com/phonicfactory/.github/blob/main/FACTORY-INDEX.md).
