// The browser's larger storage, for the saved copy of a linked restaurant. It is only ever a copy: if it
// is missing or cannot be used (a private window, say), the data comes from the server instead.

function open(): Promise<IDBDatabase> {
  return new Promise((yes, no) => {
    const r = indexedDB.open("pos", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => yes(r.result);
    r.onerror = () => no(r.error);
  });
}

async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  try {
    const d = await open();
    try {
      return await new Promise<T>((yes, no) => {
        const r = work(d.transaction("kv", mode).objectStore("kv"));
        r.onsuccess = () => yes(r.result);
        r.onerror = () => no(r.error);
      });
    } finally {
      d.close();
    }
  } catch {
    return null;
  }
}

export const readCopy = <T>(key: string) => run<T>("readonly", (s) => s.get(key) as IDBRequest<T>);

/** Writes `value`, unless `better` says the one already there should stay. Both happen in one step. */
export async function writeCopy<T>(key: string, value: T, better?: (there: T | undefined) => boolean): Promise<void> {
  await run("readwrite", (s) => {
    if (!better) return s.put(value, key) as IDBRequest<unknown>;
    const there = s.get(key) as IDBRequest<T | undefined>;
    there.addEventListener("success", () => {
      if (better(there.result)) s.put(value, key);
    });
    return there as IDBRequest<unknown>;
  });
}

export const dropCopy = (key: string) => run("readwrite", (s) => s.delete(key) as IDBRequest<undefined>);
