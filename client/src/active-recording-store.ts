// Large action histories live in IndexedDB; localStorage keeps a small resume marker.
let database: Promise<IDBDatabase | null> | undefined;
function open() {
  return database ??= new Promise(resolve => {
    try {
      const request = indexedDB.open("seed-tower-defense-active-recording", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("save");
      request.onsuccess = () => resolve(request.result);
      request.onerror = request.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
}
export async function readActiveRecording(): Promise<string | null> {
  const db = await open();
  if (!db) return null;
  return new Promise(resolve => {
    const request = db.transaction("save").objectStore("save").get("active");
    request.onsuccess = () => resolve(typeof request.result === "string" ? request.result : null);
    request.onerror = () => resolve(null);
  });
}
export async function writeActiveRecording(state: string): Promise<boolean> {
  const db = await open();
  if (!db) return false;
  return new Promise(resolve => {
    const transaction = db.transaction("save", "readwrite"), store = transaction.objectStore("save");
    // Compare inside the transaction so an older asynchronous save cannot win.
    const request = store.get("active");
    request.onsuccess = () => {
      const next = JSON.parse(state), old = typeof request.result === "string" ? JSON.parse(request.result) : null;
      const revision = (g: typeof next) => (g.recording?.actions.length ?? 0) + (g.recording?.events.length ?? 0);
      if (!old || next.gameNumber > old.gameNumber || (next.gameNumber === old.gameNumber
        && (next.tick > old.tick || (next.tick === old.tick && revision(next) >= revision(old))))) store.put(state, "active");
    };
    transaction.oncomplete = () => resolve(true);
    transaction.onabort = transaction.onerror = () => resolve(false);
  });
}
