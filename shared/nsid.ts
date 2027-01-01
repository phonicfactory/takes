import { NSID } from "@phonicfactory/antiphony-shared/nsid";

/** Takes' own NSID root. Defined once (FACTORY.md § 3). Record addresses are permanent, so don't rename it. */
export const NSID_ROOT = "com.phonicfactory.takes";

/** A person's private vault: one personal space in their own account. */
export const VAULT_SPACE = `${NSID_ROOT}.vault`;
/** One take, copied for the people its owner picked. The space key is the take's id. */
export const SHARED_SPACE = `${NSID_ROOT}.shared`;
/** What Takes knows about a recording: title, transcript, marks, where it's filed. */
export const NOTE = `${NSID_ROOT}.note`;
/** The recording itself. Antiphony's record, so Antiphony can read and transcribe it where it lies. */
export const AUDIO_POST = NSID.AudioPost;
