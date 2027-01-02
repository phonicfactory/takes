import { AuthLock, createAtprotoAuth, d1Store, durableObjectLock } from "@phonicfactory/atproto-cf-auth/server";
import { createApp, type Services } from "./app";
import { didDocument } from "./did";
import type { Env } from "./env";
import { LiveRoom, liveRooms } from "./live";
import { SHARE_SCOPE, sharedTakes } from "./sharing";
import { writeTitle, type TextModel } from "./title";
import { createNews, createTranscriber } from "./transcriber";
import { AUDIO_SCOPE, VAULT_SCOPE } from "./vault";

export { AuthLock, LiveRoom };

let services: Promise<Services> | undefined;

async function build(env: Env): Promise<Services> {
  if (!env.SESSION_SECRET) throw new Error("SESSION_SECRET is not set");
  const ai = env.AI as TextModel | undefined;
  return {
    auth: createAtprotoAuth({
      appName: "Takes",
      store: d1Store(env.DB),
      secret: env.SESSION_SECRET,
      conditionalScopes: [{ scope: `${VAULT_SCOPE} ${AUDIO_SCOPE} ${SHARE_SCOPE}` }],
      requestLock: durableObjectLock(env.AUTH_LOCK),
      ...(env.OAUTH_PRIVATE_KEY ? { privateKeys: [env.OAUTH_PRIVATE_KEY] } : {}),
    }),
    shared: sharedTakes(),
    transcriber: await createTranscriber(env),
    news: createNews(env),
    live: liveRooms(env.LIVE),
    title: ai ? (text) => writeTitle(ai, text, env.TITLE_MODEL) : null,
    didDocument: env.TAKES_DID && env.ANTIPHONY_SERVICE_AUTH_KEY ? didDocument(env.TAKES_DID, env.ANTIPHONY_SERVICE_AUTH_KEY) : null,
  };
}

const app = createApp((c) => {
  services ??= build(c.env as Env).catch((err: unknown) => {
    services = undefined;
    throw err;
  });
  return services;
});

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
