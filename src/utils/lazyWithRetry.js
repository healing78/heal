import { lazy } from 'react';

export const CHUNK_RELOAD_STORAGE_KEY = 'heal_chunk_reload_at';

const CHUNK_ERROR_PATTERN =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk [\w-]+ failed|ChunkLoadError|Unable to preload CSS/i;

export function isChunkLoadError(error) {
  if (!error) return false;
  if (error.name === 'ChunkLoadError') return true;
  const msg = String(error.message || error || '');
  return CHUNK_ERROR_PATTERN.test(msg);
}

export function reloadOnceForChunkError(cooldownMs = 15000) {
  if (typeof window === 'undefined') return false;
  const now = Date.now();
  let lastReload = 0;

  try {
    if (typeof sessionStorage !== 'undefined') {
      lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY) || 0);
      if (Number.isFinite(lastReload) && now - lastReload < cooldownMs) {
        return false;
      }
      sessionStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
    }
  } catch {
    // Ignore storage access errors in restricted/private environments
  }

  window.location.reload();
  return true;
}

export function lazyWithRetry(importer) {
  return lazy(() =>
    importer().catch((error) => {
      if (isChunkLoadError(error) && reloadOnceForChunkError()) {
        return new Promise(() => {});
      }
      throw error;
    })
  );
}
