import { AntiphonyClientError } from "@phonicfactory/antiphony-client";
import { P256Keypair, verifySignature } from "@atproto/crypto";
import { describe, expect, it, vi } from "vitest";
import { didDocument } from "./did";
import { cleanTitle, writeTitle } from "./title";
import { AntiphonyTranscriber, createNews } from "./transcriber";

describe("titles", () => {
  it.each([
    ["Call the plumber", "Call the plumber"],
    ['"Call the plumber."', "Call the plumber"],
    ["Title: Call the plumber", "Call the plumber"],
    ["Sure! Here is a title you could use for this particular note", null],
    ["One\nTwo", null],
    ["", null],
  ])("%j becomes %j", (raw, title) => expect(cleanTitle(raw)).toBe(title));

  it("sends the start and end of a long take", async () => {
    const run = vi.fn(async () => ({ response: "Long story" }));
    await writeTitle({ run }, `START${"x".repeat(9000)}END`);
    const sent = JSON.stringify(run.mock.calls);
    expect(sent).toContain("START");
    expect(sent).toContain("END<");
    expect(sent.length).toBeLessThan(6000);
  });
});

it("publishes the public half of the service key, and only that", async () => {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  const doc = didDocument("did:web:takes.test", JSON.stringify(jwk));
  const multikey = doc.verificationMethod[0]!.publicKeyMultibase;
  const data = new TextEncoder().encode("hello");
  const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, data));
  expect(await verifySignature(`did:key:${multikey}`, data, signature, { allowMalleableSig: true })).toBe(true);
  expect(JSON.stringify(doc)).not.toContain(jwk.d);
});

it("believes only what Antiphony signed, about Takes", async () => {
  const [antiphony, another] = await Promise.all([P256Keypair.create(), P256Keypair.create()]);
  const id = "did:web:api.antiphony.dev";
  const lookup = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ id, verificationMethod: [{ id: `${id}#atproto`, type: "Multikey", controller: id, publicKeyMultibase: antiphony.did().slice("did:key:".length) }] }),
  );
  const read = createNews({ TAKES_DID: "did:web:takes.test", ANTIPHONY_SERVICE_AUTH_KEY: "{}" })!;
  const send = async (by: P256Keypair, originAppId = "did:web:takes.test") => {
    const body = new TextEncoder().encode(JSON.stringify({ type: "stage.settled", uri: "at://did:plc:abcdefghijklmnopqrstuvwx/dev.antiphony.audio.post/3m5abcdefgh22", stage: "assess", status: "ready", originAppId, occurredAt: new Date().toISOString() }));
    const signature = btoa(String.fromCharCode(...(await by.sign(body)))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
    return (await read(body.buffer, new Headers({ "x-antiphony-signature": `es256=${signature}` }))).status;
  };
  expect(await send(antiphony)).toBe(204);
  expect(await send(another)).toBe(401);
  expect(await send(antiphony, "did:web:elsewhere.test")).toBe(403);
  expect(lookup).toHaveBeenCalledWith("https://api.antiphony.dev/.well-known/did.json", expect.anything());
  lookup.mockRestore();
});

describe("Antiphony", () => {
  const client = () => ({ registerPost: vi.fn(), getRemotePost: vi.fn(), unregisterPost: vi.fn(), registerTenant: vi.fn(async () => ({})) });
  const HOOK = "https://takes.test/hooks/antiphony";
  const ref = { uri: "at:x", cid: "c" };
  const transcriber = (c: ReturnType<typeof client>) => new AntiphonyTranscriber(c as unknown as ConstructorParameters<typeof AntiphonyTranscriber>[0], HOOK);

  it("registers Takes when Antiphony hasn't met it, then tries again", async () => {
    const c = client();
    c.registerPost.mockRejectedValueOnce(new AntiphonyClientError(403, "Forbidden", "call dev.antiphony.tenant.registerTenant first")).mockResolvedValueOnce({});
    await transcriber(c).start(ref, "pass");
    expect(c.registerTenant).toHaveBeenCalledWith({ webhookUrl: HOOK });
    expect(c.registerPost).toHaveBeenCalledTimes(2);
  });

  it("asks for news once, and again next time if that didn't work", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const c = client();
    const t = transcriber(c);
    c.registerTenant.mockRejectedValueOnce(new Error("busy"));
    for (let i = 0; i < 3; i++) await t.start(ref, "pass");
    expect(c.registerTenant).toHaveBeenCalledTimes(2);
    expect(c.registerPost).toHaveBeenLastCalledWith(expect.objectContaining({ processing: expect.objectContaining({ transcribe: true, assess: true }) }));
  });

  const words = { status: "ready", transcript: { segments: [] } };
  const answer = (id: string, yes: number) => ({ id, top: yes > 500 ? "true" : "false", distribution: [{ value: "true", probability: yes }, { value: "false", probability: 1000 - yes }] });
  it.each([
    [{ processing: { transcribe: "pending", assess: "pending" } }, { status: "pending" }],
    [{ processing: { transcribe: "failed", assess: "skipped" } }, { status: "failed", intent: null }],
    [{ processing: { transcribe: "ready" } }, { ...words, intent: null }],
    [{ processing: { transcribe: "ready", assess: "pending" } }, words],
    [{ processing: { transcribe: "ready", assess: "failed" } }, { ...words, intent: null }],
    [{ processing: { transcribe: "ready", assess: "ready" }, assessment: { answers: [answer("intent.todo", 910), answer("intent.addressed", 40)] } }, { ...words, intent: { todo: 910, addressed: 40 } }],
    [{ processing: { transcribe: "ready", assess: "ready" }, assessment: { answers: [answer("quality.speech", 910)] } }, { ...words, intent: null }],
  ])("reads %j", async (embed, expected) => {
    const c = client();
    c.getRemotePost.mockResolvedValue({ embed });
    expect(await transcriber(c).read("at:x")).toEqual(expected);
  });
});
