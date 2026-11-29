const BOOKMARK_SYNC_CACHE_PREFIX = "mikoroku:bookmark-sync:v1:";
const BOOKMARK_SYNC_CACHE_TTL_MS = 15 * 60 * 1000;

function cacheKey(uid: string): string {
  return `${BOOKMARK_SYNC_CACHE_PREFIX}${uid}`;
}

export function hasFreshBookmarkSync(uid: string): boolean {
  if (!uid) return false;
  try {
    const savedAt = Number(localStorage.getItem(cacheKey(uid)));
    const age = Date.now() - savedAt;
    return Number.isFinite(savedAt) && savedAt > 0 && age >= 0 &&
      age < BOOKMARK_SYNC_CACHE_TTL_MS;
  } catch (error) {
    console.warn("Bookmark sync cache could not be checked.", error);
    return false;
  }
}

export function markBookmarkSyncFresh(uid: string): void {
  if (!uid) return;
  try {
    localStorage.setItem(cacheKey(uid), String(Date.now()));
  } catch (error) {
    console.warn("Bookmark sync cache could not be saved.", error);
  }
}

export function invalidateBookmarkSync(uid: string): void {
  if (!uid) return;
  try {
    localStorage.removeItem(cacheKey(uid));
  } catch (error) {
    console.warn("Bookmark sync cache could not be invalidated.", error);
  }
}
