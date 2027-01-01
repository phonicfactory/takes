import { createSignInController, HANDLE_INPUT_ATTRIBUTES, type AuthClient, type AuthError, type SignInController } from "@phonicfactory/atproto-cf-auth/client";
import { useEffect, useState, useSyncExternalStore, type KeyboardEvent, type SubmitEvent } from "react";
import { SYNC_PROBLEMS } from "../lib/problems";

interface Props {
  auth: AuthClient;
  /** Who was signed in here last. */
  lastHandle: string | undefined;
  /** They're signed in, but without private storage. */
  noVault: boolean;
  /** A sign-in that came back without working. */
  authError: AuthError | null;
}

/** Signing in with a handle, with accounts suggested while it's typed. atproto-cf-auth does the work. */
export function SignIn(props: Props) {
  const { auth, lastHandle, authError } = props;
  const [controller, setController] = useState<SignInController | null>(null);
  // Made in an effect, so StrictMode's second mount gets one that hasn't been destroyed.
  useEffect(() => {
    const made = createSignInController({
      signIn: (handle) => auth.signIn(handle, { returnTo: "/" }),
      signUp: () => auth.signUp({ returnTo: "/" }),
      typeahead: true,
    });
    if (lastHandle) {
      made.setQuery(lastHandle);
      // It's already whole, so there's nothing to look up.
      made.closeSuggestions();
    }
    if (authError) made.setError(authError);
    setController(made);
    return () => made.destroy();
  }, [auth, lastHandle, authError]);
  return controller && <Form {...props} controller={controller} />;
}

const LIST = "handle-suggestions";
const optionId = (index: number) => `${LIST}-${index}`;

function Form({ controller, noVault }: Props & { controller: SignInController }) {
  const { query, suggestions, activeIndex, status, action, error } = useSyncExternalStore(controller.subscribe, controller.getState);
  const busy = status === "loading";
  const open = suggestions.length > 0;

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    void controller.submit();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!open) return;
    if (event.key === "ArrowDown") controller.moveActive(1);
    else if (event.key === "ArrowUp") controller.moveActive(-1);
    else if (event.key === "Escape") controller.closeSuggestions();
    else return;
    event.preventDefault();
  };

  return (
    <>
      {noVault && <p className="notice small">{SYNC_PROBLEMS.no_vault} Sign in again to allow it.</p>}
      <p>Takes works without an account. Sign in to get the words, and to have your takes on every device.</p>
      <form onSubmit={submit}>
        <label htmlFor="handle">Your Bluesky handle</label>
        <div className="suggesting">
          <input
            id="handle"
            className="field"
            {...HANDLE_INPUT_ATTRIBUTES}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={LIST}
            aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
            aria-describedby="handle-hint"
            value={query}
            onChange={(event) => controller.setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            onBlur={() => controller.closeSuggestions()}
            readOnly={busy}
            required
          />
          <ul id={LIST} className="suggestions" role="listbox" aria-label="Accounts" hidden={!open}>
            {suggestions.map((account, i) => (
              <li
                key={account.did}
                id={optionId(i)}
                role="option"
                aria-selected={i === activeIndex}
                // Pressing one mustn't take focus from the field, which would close the list first.
                onPointerDown={(event) => event.preventDefault()}
                onMouseDown={(event) => event.preventDefault()}
                onPointerMove={() => controller.setActive(i)}
                onClick={() => void controller.choose(account)}
              >
                {account.avatar ? <img src={account.avatar} alt="" /> : <span className="no-face" />}
                <span>
                  {account.displayName && <strong>{account.displayName}</strong>}
                  <span className="handle">{account.handle}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p id="handle-hint" className="small hint">
          Bluesky suggests accounts from what you type.
        </p>
        <button type="submit" className="button primary" disabled={busy}>
          {busy && action === "sign-in" ? "Opening…" : "Sign in"}
        </button>
      </form>
      {error && (
        <p className="notice small" role="alert">
          {error.message}
        </p>
      )}
      <button type="button" className="link" disabled={busy} onClick={() => void controller.signUp()}>
        {busy && action === "sign-up" ? "Opening…" : "Make an account"}
      </button>
    </>
  );
}
