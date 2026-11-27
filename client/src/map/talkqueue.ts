// Speech bubbles take turns: when several tokens speak at once (PCs answering together, the AI playing a few
// voices in a row), each new line waits until the bubble typing now has finished plus a short beat to read it, so
// lines appear one after the other in the order they were said instead of all typing over each other. Bubbles
// already up stay up; only the typing (and the voice blips with it) is queued. Pure: effects.ts drives it.

/** Pause after a bubble has typed itself in before the next one starts, ms. */
export const TALK_GAP_MS = 600;
/** Most lines kept waiting: when a burst is longer the oldest waiting lines are dropped (they still are in the log). */
export const TALK_QUEUE_MAX = 6;

export class TalkQueue<T> {
  private waiting: T[] = [];
  private freeAt = 0; // when the current bubble has typed itself in and been read

  /** A new line at `now`. Returns true when it may start now (the floor is free and nobody is waiting). */
  offer(item: T, now: number): boolean {
    if (now >= this.freeAt && !this.waiting.length) return true;
    this.waiting.push(item);
    if (this.waiting.length > TALK_QUEUE_MAX) this.waiting.shift();
    return false;
  }

  /** The line that starts now took the floor for `typeMs` of typing. */
  started(now: number, typeMs: number) {
    this.freeAt = now + typeMs + TALK_GAP_MS;
  }

  /** Each frame: the next waiting line once the floor is free, else undefined. */
  next(now: number): T | undefined {
    return now >= this.freeAt ? this.waiting.shift() : undefined;
  }

  get size() {
    return this.waiting.length;
  }

  clear() {
    this.waiting = [];
    this.freeAt = 0;
  }
}
