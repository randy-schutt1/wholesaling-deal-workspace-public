import { useSyncExternalStore } from 'react';
import type { DialSequenceController, SequenceSnapshot } from '../../services/dialSequence';

/** The dial sequence's snapshot, re-rendering on every change (D-150). */
export function useSequence(controller: DialSequenceController): SequenceSnapshot {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
}

const NOOP_SUBSCRIBE = () => () => {};
const NO_SNAPSHOT = (): SequenceSnapshot | null => null;

/** The sequence's snapshot when one drives a screen; null for a manual call. */
export function useOptionalSequence(controller: DialSequenceController | undefined): SequenceSnapshot | null {
  return useSyncExternalStore(controller?.subscribe ?? NOOP_SUBSCRIBE,
    controller ? controller.getSnapshot : NO_SNAPSHOT, controller ? controller.getSnapshot : NO_SNAPSHOT);
}
