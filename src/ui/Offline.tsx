import { useOnline } from "../lib/useDevice";

/** Said calmly, because nothing is wrong: recording doesn't need a connection. */
export const Offline = () => (
  <p className="offline" role="status">
    {useOnline() ? "" : "Offline. Takes save to this device."}
  </p>
);
