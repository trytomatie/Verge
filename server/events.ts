// A ring of recent happenings for the AI to long-poll (wait_for_events): game events plus what
// players and the DM did. Numbered so a reader can ask for everything after n.

export interface HubEvent {
  n: number;
  t: number;
  kind: string; // 'event' | 'action' | 'note' ...
  [k: string]: unknown;
}

export function createHub(keep = 500) {
  const ring: HubEvent[] = [];
  let n = 0;
  let waiters: (() => void)[] = [];
  const listeners = new Set<(e: HubEvent) => void>();

  return {
    push(kind: string, data: Record<string, unknown>) {
      ring.push({ ...data, n: ++n, t: Date.now(), kind });
      if (ring.length > keep) ring.shift();
      const w = waiters;
      waiters = [];
      for (const f of w) f();
      for (const f of listeners) f(ring[ring.length - 1]);
    },
    /** Calls fn with every new entry (the app-run AI DM, server/aidm.ts); returns the unsubscribe. */
    listen(fn: (e: HubEvent) => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    get last() {
      return n;
    },
    since(after: number) {
      return ring.filter(e => e.n > after);
    },
    /** Resolves with the events after `after`, waiting up to `ms` for the first one. */
    async wait(after: number, ms: number): Promise<HubEvent[]> {
      if (n <= after) await new Promise<void>(res => {
        const done = () => {
          clearTimeout(timer);
          res();
        };
        const timer = setTimeout(() => {
          waiters = waiters.filter(f => f !== done);
          res();
        }, ms);
        waiters.push(done);
      });
      return ring.filter(e => e.n > after);
    },
  };
}
export type Hub = ReturnType<typeof createHub>;
