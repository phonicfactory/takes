export interface Env {
  ASSETS: Fetcher;
  /** Sign-in sessions, sealed. Nothing about takes. */
  DB: D1Database;
  AUTH_LOCK: DurableObjectNamespace;
  /** Tells a screen that something it waits for has changed (live.ts). */
  LIVE: DurableObjectNamespace;
  /** Writes titles. Optional: without it the app makes its own from the first words. */
  AI?: Ai;
  SESSION_SECRET?: string;
  /** ES256 private JWK. Makes Takes a confidential client, whose sessions last much longer. */
  OAUTH_PRIVATE_KEY?: string;
  /** did:web this Worker answers for, and its ES256 key (JWK). Without both, nothing is transcribed. */
  TAKES_DID?: string;
  ANTIPHONY_SERVICE_AUTH_KEY?: string;
  ANTIPHONY_BASE_URL?: string;
  ANTIPHONY_SERVICE_DID?: string;
  TITLE_MODEL?: string;
}
