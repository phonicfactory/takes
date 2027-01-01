import { useOnline } from "../lib/useDevice";

/** Said calmly, because nothing is wrong: recording doesn't need a connection. */
export function Offline({ demo }: { demo: boolean }) {
  const online = useOnline();
  if (demo) {
    return (
      <p className="offline">
        Demo. Nothing here is real, saved or sent. <a href="/">Leave</a>
      </p>
    );
  }
  return (
    <p className="offline" role="status">
      {online ? "" : "Offline. Takes save to this device."}
    </p>
  );
}
