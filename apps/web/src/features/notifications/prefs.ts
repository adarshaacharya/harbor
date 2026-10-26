import { useSyncExternalStore } from 'react'

/** Which new customer messages alert this browser. Bell items (mentions, assignments…) always do. */
export type MessageAlerts = 'needs-me' | 'all' | 'none'
export type NotificationPrefs = { sound: boolean; desktop: boolean; messages: MessageAlerts }

const KEY = 'omni:notifications'
const DEFAULTS: NotificationPrefs = { sound: true, desktop: true, messages: 'needs-me' }
const listeners = new Set<() => void>()
let cached: NotificationPrefs | undefined

function read(): NotificationPrefs {
  if (cached) return cached
  try {
    cached = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
  } catch {
    cached = DEFAULTS
  }
  return cached ?? DEFAULTS
}

export function setNotificationPrefs(next: Partial<NotificationPrefs>) {
  cached = { ...read(), ...next }
  try {
    localStorage.setItem(KEY, JSON.stringify(cached))
  } catch {}
  for (const l of listeners) l()
}

/** Per-browser notification settings: sound and pop-ups belong to a device, not an account. */
export function useNotificationPrefs() {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange)
      return () => void listeners.delete(onChange)
    },
    read,
    () => DEFAULTS,
  )
}
export const getNotificationPrefs = read
