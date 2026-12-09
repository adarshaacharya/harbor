import { useSyncExternalStore } from 'react'

/**
 * The shop this browser tab works in. Kept per tab (sessionStorage), so two tabs can be in two shops;
 * every API call and the live connection send it, and the server checks the person belongs to it.
 */
const KEY = 'harbor.shop'
const listeners = new Set<() => void>()

function read() {
  try {
    return sessionStorage.getItem(KEY)
  } catch {
    return null
  }
}

let current = read()

export const getShopId = () => current

export function setShopId(id: string) {
  if (id === current) return
  current = id
  try {
    sessionStorage.setItem(KEY, id)
  } catch {
    // Private mode: the tab still works in this shop until it reloads.
  }
  for (const listener of listeners) listener()
}

export function useShopId() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current,
  )
}
