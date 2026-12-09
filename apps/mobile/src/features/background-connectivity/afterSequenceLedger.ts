export type ResumeSyncReason = "app-active" | "network-changed" | "reconnected";

export interface ResumeSyncEvent {
  readonly generation: number;
  readonly reason: ResumeSyncReason;
  readonly timestampMs: number;
}

const MAX_TRACKED_STREAMS = 128;

const sequenceWatermarks = new Map<string, number>();
const resumeSyncListeners = new Set<(event: ResumeSyncEvent) => void>();
let resumeSyncGeneration = 0;

function streamKey(environmentId: string, managerThreadId: string): string {
  return `${environmentId}\u0000${managerThreadId}`;
}

/**
 * Records the highest durable task-manager event sequence observed for a given
 * environment + manager thread so re-subscriptions after backgrounding or network
 * drops replay strictly from `afterSequence` without losing events.
 */
export function recordTaskEventSequence(
  environmentId: string,
  managerThreadId: string,
  sequence: number,
): number {
  if (!Number.isFinite(sequence) || sequence <= 0) {
    return getTaskEventAfterSequence(environmentId, managerThreadId);
  }
  const normalized = Math.floor(sequence);
  const key = streamKey(environmentId, managerThreadId);
  const previous = sequenceWatermarks.get(key) ?? 0;
  const next = Math.max(previous, normalized);

  // Refresh insertion order for bounded LRU eviction.
  if (sequenceWatermarks.has(key)) {
    sequenceWatermarks.delete(key);
  } else if (sequenceWatermarks.size >= MAX_TRACKED_STREAMS) {
    const oldestKey = sequenceWatermarks.keys().next().value;
    if (oldestKey !== undefined) {
      sequenceWatermarks.delete(oldestKey);
    }
  }
  sequenceWatermarks.set(key, next);
  return next;
}

export function getTaskEventAfterSequence(environmentId: string, managerThreadId: string): number {
  return sequenceWatermarks.get(streamKey(environmentId, managerThreadId)) ?? 0;
}

export function clearTaskEventSequencesForEnvironment(environmentId: string): void {
  const prefix = `${environmentId}\u0000`;
  for (const key of Array.from(sequenceWatermarks.keys())) {
    if (key.startsWith(prefix)) {
      sequenceWatermarks.delete(key);
    }
  }
}

export function resetTaskEventSequenceLedgerForTest(): void {
  sequenceWatermarks.clear();
  resumeSyncListeners.clear();
  resumeSyncGeneration = 0;
}

export function getResumeSyncGeneration(): number {
  return resumeSyncGeneration;
}

export function notifyResumeSync(
  reason: ResumeSyncReason,
  timestampMs: number = Date.now(),
): ResumeSyncEvent {
  resumeSyncGeneration += 1;
  const event: ResumeSyncEvent = {
    generation: resumeSyncGeneration,
    reason,
    timestampMs,
  };
  for (const listener of Array.from(resumeSyncListeners)) {
    if (resumeSyncListeners.has(listener)) {
      listener(event);
    }
  }
  return event;
}

export function subscribeResumeSync(listener: (event: ResumeSyncEvent) => void): () => void {
  resumeSyncListeners.add(listener);
  return () => {
    resumeSyncListeners.delete(listener);
  };
}
