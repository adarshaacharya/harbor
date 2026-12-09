import type { PushSubscriptionBody } from '@harbor/shared'
import { setNotificationPrefs } from './prefs'

/** Web Push needs a service worker and the Push API; iPhones only offer it once the app is on the home screen. */
export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

/** Registers the service worker once per page load. It only handles push; it never caches anything. */
export function registerServiceWorker(onOpen: (url: string) => void) {
  if (!('serviceWorker' in navigator)) return
  void navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('[push] service worker', err))
  // A click on a notification while the app is open asks this tab to go to the chat.
  navigator.serviceWorker.addEventListener('message', (event) => {
    const data = event.data as { type?: string; url?: string } | undefined
    if (data?.type === 'open' && data.url) onOpen(new URL(data.url).pathname + new URL(data.url).search)
  })
}

async function api<T>(path: string, init?: RequestInit) {
  const res = await fetch(`/api/push${path}`, { ...init, headers: { 'Content-Type': 'application/json' } })
  if (!res.ok)
    throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? res.statusText)
  return res.json() as Promise<T>
}

function keyBytes(base64url: string) {
  const base64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
}

export async function currentSubscription() {
  if (!pushSupported()) return null
  const registration = await navigator.serviceWorker.getRegistration('/sw.js')
  return (await registration?.pushManager.getSubscription()) ?? null
}

/** Asks for permission, subscribes this browser and tells the server. Returns false if the teammate said no. */
export async function enablePush() {
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return false
  const registration = await navigator.serviceWorker.register('/sw.js')
  await navigator.serviceWorker.ready
  const { publicKey } = await api<{ publicKey: string }>('/key')
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }))
  await api('/subscriptions', { method: 'POST', body: JSON.stringify(subscription.toJSON() as PushSubscriptionBody) })
  setNotificationPrefs({ push: true })
  return true
}

export async function disablePush() {
  const subscription = await currentSubscription()
  if (subscription) {
    await api('/subscriptions', { method: 'DELETE', body: JSON.stringify({ endpoint: subscription.endpoint }) }).catch(
      () => {},
    )
    await subscription.unsubscribe()
  }
  setNotificationPrefs({ push: false })
}

export const sendTestPush = () => api<{ sent: number }>('/test', { method: 'POST' })

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
let installPrompt: InstallPrompt | null = null
const installListeners = new Set<() => void>()

/** Chrome and Edge offer installing the app; the event has to be caught early, before any page asks. */
export function watchInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    installPrompt = event as InstallPrompt
    for (const l of installListeners) l()
  })
  window.addEventListener('appinstalled', () => {
    installPrompt = null
    for (const l of installListeners) l()
  })
}

export const canInstall = () => installPrompt !== null
export function onInstallChange(listener: () => void) {
  installListeners.add(listener)
  return () => void installListeners.delete(listener)
}

export async function installApp() {
  if (!installPrompt) return false
  await installPrompt.prompt()
  const { outcome } = await installPrompt.userChoice
  installPrompt = null
  for (const l of installListeners) l()
  return outcome === 'accepted'
}

/** Running from the home screen or as an installed app window. */
export const isInstalled = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true

export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent)
