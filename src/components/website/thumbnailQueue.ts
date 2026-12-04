export interface ThumbnailQueueController {
  enqueue: (maxConcurrent: number, onGrant: () => void) => () => void;
  getActiveCount: () => number;
  getPendingCount: () => number;
}

interface PendingEntry {
  id: number;
  maxConcurrent: number;
  onGrant: () => void;
  cancelled: boolean;
}

/**
 * Creates an isolated FIFO concurrency queue for thumbnail loading slots.
 * At most `maxConcurrent` thumbnails may load simultaneously; calling the
 * returned release function is idempotent and immediately schedules the next entry.
 */
export function createThumbnailConcurrencyQueue(): ThumbnailQueueController {
  let nextId = 1;
  let activeCount = 0;
  const pending: PendingEntry[] = [];

  const pump = () => {
    while (pending.length > 0) {
      const next = pending[0];
      if (next.cancelled) {
        pending.shift();
        continue;
      }
      const limit = Math.max(1, Math.round(next.maxConcurrent || 1));
      if (activeCount >= limit) {
        break;
      }
      pending.shift();
      activeCount += 1;
      try {
        next.onGrant();
      } catch {
        // Ensure a failing grant callback cannot leak an active slot
        activeCount = Math.max(0, activeCount - 1);
      }
    }
  };

  const enqueue = (maxConcurrent: number, onGrant: () => void): (() => void) => {
    const entry: PendingEntry = {
      id: nextId++,
      maxConcurrent: Math.max(1, Math.round(maxConcurrent || 1)),
      onGrant,
      cancelled: false,
    };
    let released = false;
    let granted = false;

    const wrappedGrant = () => {
      granted = true;
      onGrant();
    };
    entry.onGrant = wrappedGrant;

    pending.push(entry);
    pump();

    return () => {
      if (released) return;
      released = true;
      entry.cancelled = true;
      if (granted) {
        activeCount = Math.max(0, activeCount - 1);
        pump();
      } else {
        const idx = pending.findIndex((p) => p.id === entry.id);
        if (idx >= 0) pending.splice(idx, 1);
      }
    };
  };

  return {
    enqueue,
    getActiveCount: () => activeCount,
    getPendingCount: () => pending.filter((p) => !p.cancelled).length,
  };
}

export const sharedThumbnailQueue: ThumbnailQueueController = createThumbnailConcurrencyQueue();
