import { HANDLE_INPUT_ATTRIBUTES, isValidHandle, normalizeHandle } from "@phonicfactory/atproto-cf-auth/client";
import { useEffect, useState, type SubmitEvent } from "react";
import type { Destination } from "../../shared/note";
import { likeliest } from "../lib/words";
import type { Edge } from "../store/edge";
import type { Library } from "../store/library";
import { unanswered, type Take } from "../store/take";
import { Icon } from "./Icon";

interface Props {
  library: Library;
  take: Take;
  /** Every place, not only the two likeliest. */
  all?: boolean;
  onRouted: (edge: Edge) => void;
}

export function RouteChips({ library, take, all = false, onRouted }: Props) {
  const [naming, setNaming] = useState(false);
  const [handle, setHandle] = useState("");
  const [wrong, setWrong] = useState(false);
  /** Set from the first touch: nothing may move under a finger, or after somebody has begun to choose. */
  const [held, setHeld] = useState<Destination[] | null>(null);
  const order = held ?? likeliest(take);
  const hold = () => setHeld(order);

  const waiting = unanswered(take).map(({ id }) => id).join();
  useEffect(() => (waiting ? library.wonder(take.id) : undefined), [library, take.id, waiting]);

  const route = async (destination: Destination, target = "") => {
    const edge = await library.route(take, destination, target);
    if (edge) onRouted(edge);
  };
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target = normalizeHandle(handle);
    if (!isValidHandle(target)) return setWrong(true);
    setNaming(false);
    setHandle("");
    void route("person", target);
  };

  const chips: Record<Destination, { icon: "task" | "person" | "send"; label: string; act: () => void }> = {
    task: { icon: "task", label: "Make a task", act: () => void route("task") },
    person: { icon: "person", label: "Share with…", act: () => setNaming(!naming) },
    file: { icon: "send", label: "Send a copy", act: () => void route("file") },
  };
  return (
    <>
      <div className="routes" onPointerDown={hold} onFocus={hold}>
        {order
          .slice(0, all ? 3 : 2)
          .map((destination, i) => (
            <button type="button" key={destination} className="chip" data-first={i === 0 || undefined} aria-expanded={destination === "person" ? naming : undefined} onClick={chips[destination].act}>
              <Icon name={chips[destination].icon} />
              {chips[destination].label}
            </button>
          ))}
      </div>
      {naming && (
        <form className="name-form" onSubmit={submit}>
          <input
            className="field"
            {...HANDLE_INPUT_ATTRIBUTES}
            autoFocus
            aria-label="Their Bluesky handle"
            placeholder="them.bsky.social"
            value={handle}
            onChange={(event) => {
              setHandle(event.target.value);
              setWrong(false);
            }}
            required
          />
          <button type="submit" className="button">Share</button>
          {wrong && (
            <p className="small" role="alert">
              That isn’t a whole handle. It looks like them.bsky.social.
            </p>
          )}
        </form>
      )}
    </>
  );
}
