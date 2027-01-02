import { P256Keypair } from "@atproto/crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { AntiphonyNews } from "./news";

const NOW = Date.parse("2027-01-02T12:00:00Z");
const APP = "did:web:takes.test";
const URI = "at:space/did:plc:alice/com.phonicfactory.takes.vault/self/did:plc:alice/dev.antiphony.audio.post/3m5abcdefgh22";
const event = (change: object = {}) => ({
  type: "stage.settled",
  uri: URI,
  stage: "transcribe",
  status: "ready",
  originAppId: APP,
  occurredAt: new Date(NOW).toISOString(),
  ...change,
});

let theirs: P256Keypair;
let another: P256Keypair;
beforeAll(async () => {
  [theirs, another] = await Promise.all([P256Keypair.create(), P256Keypair.create()]);
});

async function signed(body: unknown, key = theirs) {
  const bytes = new TextEncoder().encode(typeof body === "string" ? body : JSON.stringify(body));
  const signature = btoa(String.fromCharCode(...(await key.sign(bytes)))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  return { body: bytes.buffer, signature: `es256=${signature}` };
}

function listener() {
  const published = { key: theirs, at: NOW };
  const fetchKey = vi.fn(async () =>
    Response.json({ id: "did:web:api.antiphony.dev", verificationMethod: [{ id: "did:web:api.antiphony.dev#atproto", type: "Multikey", publicKeyMultibase: published.key.did().slice("did:key:".length) }] }),
  );
  const news = new AntiphonyNews({ antiphonyUrl: "https://api.antiphony.dev", appDid: APP, now: () => published.at, fetch: fetchKey as unknown as typeof fetch });
  const read = async (body: unknown, key?: P256Keypair) => {
    const sent = await signed(body, key);
    return news.read(sent.body, sent.signature);
  };
  return { news, read, fetchKey, published };
}

describe("what Antiphony tells us", () => {
  it("hears how a step of its work on a recording ended", async () => {
    expect(await listener().read(event())).toEqual({ kind: "settled", uri: URI, stage: "transcribe", status: "ready" });
  });

  it.each([{ type: "remote.gone" }, { type: "something.new" }])("lets %j go by", async (change) => {
    expect(await listener().read(event(change))).toEqual({ kind: "other" });
  });

  it("refuses anything not signed by Antiphony, changed since, about another app, or old", async () => {
    const { news, read } = listener();
    const forged = { kind: "forged" };
    const { body, signature } = await signed(event());
    expect(await read(event(), another)).toEqual(forged);
    expect(await news.read((await signed(event({ status: "failed" }))).body, signature)).toEqual(forged);
    expect(await news.read(body, undefined)).toEqual(forged);
    expect(await read(event({ originAppId: "did:web:elsewhere.test" }))).toEqual(forged);
    expect(await read(event({ occurredAt: "2027-01-02T11:50:00Z" }))).toEqual(forged);
    expect(await read("not json")).toEqual(forged);
  });

  it("looks for a new key when the one it knows stops fitting, but not for every forgery", async () => {
    const { read, fetchKey, published } = listener();
    await read(event());
    await read(event(), another);
    await read(event(), another);
    expect(fetchKey).toHaveBeenCalledTimes(1);
    published.key = another;
    published.at += 61_000;
    expect(await read(event(), another)).toMatchObject({ kind: "settled" });
    expect(fetchKey).toHaveBeenCalledTimes(2);
  });
});
