import "@fontsource-variable/archivo/standard.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./theme/field-deck.css";
import "./ui/app.css";
import { takeAuthError } from "@phonicfactory/atproto-cf-auth/client";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { TookTooLong } from "./lib/within";
import { AFTER_SIGN_IN } from "./ui/SharedTake";
import { Library } from "./store/library";

const root = createRoot(document.getElementById("root")!);
const authError = takeAuthError();
// From "Try again" in index.html. It has done its work in sw.js.
if (new URLSearchParams(location.search).has("fresh")) history.replaceState(null, "", `/${location.hash}`);
// Somebody who signed in to hear a shared take lands back on it.
const next = sessionStorage.getItem(AFTER_SIGN_IN);
sessionStorage.removeItem(AFTER_SIGN_IN);
if (authError) location.hash = "account";
else if (next) location.hash = next;

// Loaded only when asked for.
const demo = new URLSearchParams(location.search).get("demo") === "1";
const opening: Promise<Library> = demo ? import("./demo/library").then(({ DemoLibrary }) => DemoLibrary.open()) : Library.open();

opening.then(
  (library) =>
    root.render(
      <StrictMode>
        <App library={library} authError={authError} />
      </StrictMode>,
    ),
  (err: unknown) =>
    root.render(
      err instanceof TookTooLong ? (
        <div className="notice stranded" role="alert">
          <p>This device’s storage isn’t answering, so Takes can’t open. Nothing has been deleted. Close Takes completely and open it again. If that doesn’t help, restart your phone or computer.</p>
          <a className="button" href="/">
            Try again
          </a>
        </div>
      ) : (
      <p className="notice stranded" role="alert">
        Takes can’t store anything in this browser, so it can’t record safely. Private windows often block storage. Open Takes in a normal window.
      </p>
      ),
    ),
);

if (import.meta.env.PROD && "serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js");
