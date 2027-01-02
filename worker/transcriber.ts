import {
  AntiphonyClientError,
  createServiceAuthSigner,
  importPrivateKeyJwk,
} from "@phonicfactory/antiphony-client";
import { createAudioClient, type AntiphonyAudioClient } from "@phonicfactory/antiphony-client/audio";
import type { StrongRef, Transcription } from "../shared/note";
import { TranscriptSchema } from "../shared/note";
import type { Env } from "./env";
import { ApiError } from "./errors";
import { AntiphonyNews, NEWS_PATH } from "./news";

/** Turns a recording in somebody's vault into words. Antiphony does the work and keeps a copy of the audio until `forget`. */
export interface Transcriber {
  /** `pass` is a fresh delegation from the person's own account host. */
  start(ref: StrongRef, pass: string): Promise<void>;
  read(uri: string): Promise<Transcription>;
  forget(uri: string): Promise<void>;
}

const ANTIPHONY_URL = "https://api.antiphony.dev";
const ANTIPHONY_DID = "did:web:api.antiphony.dev";

/** Null where there's no transcriber: then there's nothing to hear about. */
export const createNews = (env: Env): AntiphonyNews | null =>
  env.TAKES_DID && env.ANTIPHONY_SERVICE_AUTH_KEY ? new AntiphonyNews({ antiphonyUrl: env.ANTIPHONY_BASE_URL ?? ANTIPHONY_URL, appDid: env.TAKES_DID }) : null;

/** Null when this deployment has no identity to call Antiphony with. Takes still records and syncs. */
export async function createTranscriber(env: Env): Promise<Transcriber | null> {
  if (!env.TAKES_DID || !env.ANTIPHONY_SERVICE_AUTH_KEY) return null;
  const privateKey = await importPrivateKeyJwk(JSON.parse(env.ANTIPHONY_SERVICE_AUTH_KEY) as JsonWebKey);
  return new AntiphonyTranscriber(
    createAudioClient({
      baseUrl: env.ANTIPHONY_BASE_URL ?? ANTIPHONY_URL,
      signServiceAuth: createServiceAuthSigner({ iss: env.TAKES_DID, aud: env.ANTIPHONY_SERVICE_DID ?? ANTIPHONY_DID, privateKey }),
      fetch: (input, init) => fetch(input, init),
    }),
    `https://${env.TAKES_DID.slice("did:web:".length)}${NEWS_PATH}`,
  );
}

export class AntiphonyTranscriber implements Transcriber {
  private subscribed = false;
  constructor(
    private readonly client: Pick<AntiphonyAudioClient, "registerPost" | "getRemotePost" | "unregisterPost" | "registerTenant">,
    private readonly webhookUrl: string,
  ) {}

  async start(ref: StrongRef, pass: string): Promise<void> {
    // `standard` is Whisper on Workers AI. No denoise: it's for listening, and the original is what we play.
    const registering = this.call(() => this.client.registerPost({ ...ref, delegationToken: pass, processing: { transcribe: true, classes: { transcribe: "standard" } } }));
    await Promise.all([registering, this.subscribe()]);
  }

  async read(uri: string): Promise<Transcription> {
    const { embed } = await this.call(() => this.client.getRemotePost(uri));
    if (embed?.transcript) return { status: "ready", transcript: TranscriptSchema.parse(embed.transcript) };
    switch (embed?.processing?.transcribe) {
      case "pending":
        return { status: "pending" };
      // Nothing was said, or nothing Whisper could make out.
      case "ready":
        return { status: "ready", transcript: { segments: [] } };
      case "skipped":
        return { status: "unavailable" };
      default:
        return { status: "failed" };
    }
  }

  async forget(uri: string): Promise<void> {
    await this.call(() => this.client.unregisterPost({ uri }));
  }

  /** Once for each copy of the Worker, so Antiphony finds out by itself if we move or it forgets. Nothing depends on it. */
  private async subscribe(): Promise<void> {
    if (this.subscribed) return;
    this.subscribed = true;
    await this.client.registerTenant({ webhookUrl: this.webhookUrl }).catch(() => {
      this.subscribed = false;
      console.error("antiphony: couldn't subscribe");
    });
  }

  /** Antiphony wants an app registered before its first call. Registering twice is harmless. */
  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      try {
        return await fn();
      } catch (err) {
        if (!isUnregistered(err)) throw err;
        await this.client.registerTenant({ webhookUrl: this.webhookUrl });
        return await fn();
      }
    } catch (err) {
      if (!(err instanceof AntiphonyClientError)) throw new ApiError("upstream", "antiphony: no answer");
      throw new ApiError(err.status === 404 || err.status === 410 ? "not_found" : "upstream", `antiphony: ${err.status} ${err.code}`);
    }
  }
}

const isUnregistered = (err: unknown) =>
  err instanceof AntiphonyClientError && err.status === 403 && err.message.includes("dev.antiphony.tenant.register");
