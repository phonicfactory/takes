import { useState } from "react";

/** A button that asks once before doing something that can't be undone. */
export function Sure({ label, question, yes, onYes }: { label: string; question: string; yes: string; onYes: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <button type="button" className="link" onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  return (
    <p className="sure" role="alert">
      {question}
      <button type="button" className="button danger" onClick={onYes}>
        {yes}
      </button>
      <button type="button" className="link" onClick={() => setAsking(false)}>
        Never mind
      </button>
    </p>
  );
}
