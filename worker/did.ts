import { formatMultikey, P256_JWT_ALG, p256Plugin } from "@atproto/crypto";
import { z } from "zod";

const EcKey = z.object({ kty: z.literal("EC"), crv: z.literal("P-256"), x: z.string(), y: z.string() });

/** Who Takes is, for Antiphony to check its calls against. Served at `/.well-known/did.json`. */
export function didDocument(did: string, privateJwk: string) {
  const { x, y } = EcKey.parse(JSON.parse(privateJwk));
  const point = new Uint8Array([4, ...base64url(x), ...base64url(y)]);
  return {
    "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"],
    id: did,
    verificationMethod: [
      { id: `${did}#atproto`, type: "Multikey", controller: did, publicKeyMultibase: formatMultikey(P256_JWT_ALG, p256Plugin.compressPubkey(point)) },
    ],
  };
}

const base64url = (text: string) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
