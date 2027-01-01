import "@fontsource-variable/archivo/standard.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./theme/field-deck.css";
import "./ui/app.css";
import { takeAuthError } from "@phonicfactory/atproto-cf-auth/client";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { AFTER_SIGN_IN } from "./ui/SharedTake";
import { Library } from "./store/library";

const root = createRoot(document.getElementById("root")!);
const authError = takeAuthError();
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
        <App library={library} authError={authError?.message ?? null} />
      </StrictMode>,
    ),
  () =>
    root.render(
      <p className="notice stranded" role="alert">
        Takes can’t store anything in this browser, so it can’t record safely. Private windows often block storage. Open Takes in a normal window.
      </p>,
    ),
);

if (import.meta.env.PROD && "serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js");
