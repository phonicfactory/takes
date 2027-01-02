import { WEBHOOK_EVENT_TYPES, WebhookEventSchema, type StageSettledWebhook } from "@phonicfactory/antiphony-shared/types/webhooks";
import { extractAtprotoMultikey, verifyWebhookSignature } from "@phonicfactory/antiphony-shared/utils";

/** Where Antiphony sends its events. Outside /api, which only answers our own pages. */
export const NEWS_PATH = "/hooks/antiphony";
/** Older than this and it's somebody playing back an old one. Antiphony stops trying within seconds. */
const FRESH_MS = 5 * 60_000;
/** A key that doesn't fit may have been replaced, so look again, but not for every forgery. */
const KEY_AGAIN_MS = 60_000;

/** `settled`: Antiphony has finished a step of its work on one recording, or given up on it. */
export type News = { kind: "forged" } | { kind: "other" } | ({ kind: "settled" } & Pick<StageSettledWebhook, "uri" | "stage" | "status">);

interface Config {
  /** Its DID document has the key it signs with. */
  antiphonyUrl: string;
  /** Takes, as Antiphony knows it. */
  appDid: string;
  now?: () => number;
  fetch?: typeof fetch;
}

/** Reads Antiphony's signed events. Nothing in one is believed before its signature is checked. */
export class AntiphonyNews {
  private key: { value: string; at: number } | undefined;
  constructor(private readonly config: Config) {}

  async read(body: ArrayBuffer, signature: string | undefined): Promise<News> {
    if (!signature || !(await this.signed(body, signature))) return { kind: "forged" };
    let sent: unknown;
    try {
      sent = JSON.parse(new TextDecoder().decode(body));
    } catch {
      return { kind: "forged" };
    }
    // A kind that came after this was written isn't a mistake.
    const type = (sent as { type?: unknown } | null)?.type;
    if (!(WEBHOOK_EVENT_TYPES as readonly unknown[]).includes(type)) return { kind: "other" };
    const { data: event } = WebhookEventSchema.safeParse(sent);
    if (!event || event.originAppId !== this.config.appDid) return { kind: "forged" };
    if (Math.abs(this.now() - Date.parse(event.occurredAt)) > FRESH_MS) return { kind: "forged" };
    return event.type === "stage.settled" ? { kind: "settled", uri: event.uri, stage: event.stage, status: event.status } : { kind: "other" };
  }

  private async signed(rawBody: ArrayBuffer, signatureHeader: string): Promise<boolean> {
    const fits = (publicKey: string) => verifyWebhookSignature({ publicKey, rawBody, signatureHeader });
    const known = this.key;
    if (known && (await fits(known.value))) return true;
    if (known && this.now() - known.at < KEY_AGAIN_MS) return false;
    const value = await this.fetchKey();
    this.key = { value, at: this.now() };
    return value !== known?.value && fits(value);
  }

  private async fetchKey(): Promise<string> {
    const get = this.config.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
    const res = await get(new URL("/.well-known/did.json", this.config.antiphonyUrl).href, { signal: AbortSignal.timeout(2000) });
    const key = res.ok ? extractAtprotoMultikey(await res.json()) : null;
    if (!key) throw new Error("Antiphony's identity has no signing key");
    return key;
  }

  private now = () => (this.config.now ?? Date.now)();
}
