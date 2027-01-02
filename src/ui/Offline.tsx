import { useOnline } from "../lib/useDevice";

/** Goes right under a page's title, in the same place on each. Said calmly, because nothing is wrong: recording doesn't need a connection. */
export function Offline({ demo }: { demo: boolean }) {
  const online = useOnline();
  if (demo) {
    return (
      <p className="offline">
        Demo, with made-up takes. <a href="/">Leave</a>
      </p>
    );
  }
  return (
    <p className="offline" role="status">
      {online ? "" : "Offline. Takes save to this device."}
    </p>
  );
}
