import { useState, type ReactNode } from "react";
import { Icon } from "./Icon";

/** A section that starts closed, and stays how you left it. */
export function Fold({ name, title, count, children }: { name: string; title: string; count: number; children: ReactNode }) {
  const key = `takes:open:${name}`;
  const [open, setOpen] = useState(() => localStorage.getItem(key) === "yes");
  const toggle = () => {
    if (open) localStorage.removeItem(key);
    else localStorage.setItem(key, "yes");
    setOpen(!open);
  };
  return (
    <section className="fold" data-open={open || undefined}>
      <h3>
        <button type="button" onClick={toggle} aria-expanded={open} aria-controls={`fold-${name}`}>
          <Icon name="fold" />
          {title} <span className="count">{count}</span>
        </button>
      </h3>
      <div id={`fold-${name}`} hidden={!open}>
        {open && children}
      </div>
    </section>
  );
}
