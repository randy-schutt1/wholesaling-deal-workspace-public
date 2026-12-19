// Serialising read-modify-write against a single record.
//
// The pattern this exists for: load a record, change one field, save the whole thing back.
// It is everywhere in this app, because IndexedDB stores whole documents. Two of those
// overlapping on the same record loses a field outright — the second save is built on a
// snapshot taken before the first landed, so the first change silently disappears. Nothing
// throws, nothing warns, and the only evidence is a value that quietly went back to what it
// was.
//
// It is easy to reach: a workspace card and a call script writing the same tick map, or an
// operator tabbing between two inline fields fast enough that the first save has not
// finished. Neither is exotic; both were found in testing.

/**
 * A per-key queue. Tasks with the same key run one after another; different keys run freely.
 *
 * Each caller gets its own queue via `createWriteQueue()` rather than sharing one global,
 * so an unrelated store cannot be held up behind this one and the keys cannot collide.
 */
export function createWriteQueue(): <T>(key: string, task: () => Promise<T>) => Promise<T> {
  const chains = new Map<string, Promise<unknown>>();

  return function queue<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = chains.get(key) ?? Promise.resolve();
    // Run after the previous task whether it resolved or rejected — one failed write must
    // not strand every later one behind it.
    const run = previous.then(task, task);
    const settled: Promise<void> = run.then(() => undefined, () => undefined).then(() => {
      // Only the tail clears the entry, so a task queued in the meantime is not orphaned.
      if (chains.get(key) === settled) chains.delete(key);
    });
    chains.set(key, settled);
    return run;
  };
}
