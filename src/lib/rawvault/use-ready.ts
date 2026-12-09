import { useEffect, useState } from "react";

/** False on the server and the first client paint so both HTML trees match. */
export function useClientReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return ready;
}
