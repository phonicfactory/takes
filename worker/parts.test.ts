import { AntiphonyClientError } from "@phonicfactory/antiphony-client";
import { verifySignature } from "@atproto/crypto";
import { describe, expect, it, vi } from "vitest";
import { didDocument } from "./did";
import { cleanTitle, writeTitle } from "./title";
import { AntiphonyTranscriber } from "./transcriber";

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
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    const c = client();
    const t = transcriber(c);
    c.registerTenant.mockRejectedValueOnce(new Error("busy"));
    for (let i = 0; i < 3; i++) await t.start(ref, "pass");
    expect(c.registerTenant).toHaveBeenCalledTimes(2);
    expect(c.registerPost).toHaveBeenCalledTimes(3);
  });

  it.each([
    [{ processing: { transcribe: "pending" } }, { status: "pending" }],
    [{ processing: { transcribe: "failed" } }, { status: "failed" }],
    [{ processing: { transcribe: "ready" } }, { status: "ready", transcript: { segments: [] } }],
  ])("reads %j", async (embed, expected) => {
    const c = client();
    c.getRemotePost.mockResolvedValue({ embed });
    expect(await transcriber(c).read("at:x")).toEqual(expected);
  });
});
