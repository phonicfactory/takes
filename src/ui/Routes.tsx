import { useState } from "react";
import { soundsLikeTask, toMarkdownTask, nameOf } from "../lib/words";
import { plainText } from "../lib/cadence";
import type { Library } from "../store/library";
import type { Take } from "../store/take";
import { Icon } from "./Icon";

/** Where a take can go. The likeliest comes first. */
export function Routes({ library, take, onFiled }: { library: Library; take: Take; onFiled: (message: string) => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const task = take.transcript !== null && soundsLikeTask(plainText(take.transcript));

  const keep = async () => {
    await library.change(take.id, { place: "kept" });
    onFiled("Kept in your vault");
  };
  const toTask = async () => {
    try {
      await navigator.clipboard.writeText(toMarkdownTask(take));
    } catch {
      return setProblem("Your browser wouldn’t let us copy. Allow the clipboard for this site, then try again.");
    }
    await library.change(take.id, { place: "done" });
    onFiled("Task copied. Paste it into your list.");
  };
  const send = async () => {
    try {
      const sound = await library.sound(take);
      const file = new File([sound], `${nameOf(take).replace(/[^\p{L}\p{N} -]/gu, "").trim() || "take"}.${take.mimeType.split("/")[1]}`, { type: take.mimeType });
      if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file], title: nameOf(take) });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    } catch (err) {
      // Closing the share sheet isn't a failure.
      if (!(err instanceof DOMException && err.name === "AbortError")) setProblem("That take’s sound isn’t here yet. Go online and try again.");
    }
  };

  const chips = [
    <button key="keep" className="chip" data-first={!task || undefined} onClick={() => void keep()} disabled={take.place === "kept"}>
      <Icon name="keep" />
      {take.place === "kept" ? "Kept" : "Keep"}
    </button>,
    <button key="task" className="chip" data-first={task || undefined} onClick={() => void toTask()}>
      <Icon name="task" />
      Copy as task
    </button>,
  ];
  return (
    <div className="routes">
      {task ? chips.reverse() : chips}
      <button className="chip" onClick={() => void send()}>
        <Icon name="send" />
        Send a copy
      </button>
      {problem && (
        <p className="small" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
