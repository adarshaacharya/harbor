import { type EffectCallback, useEffect } from 'react'

/** Runs once when the component mounts (and its cleanup on unmount): only for syncing with something outside React. */
export function useMountEffect(effect: EffectCallback) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once on mount by design
  useEffect(effect, [])
}
