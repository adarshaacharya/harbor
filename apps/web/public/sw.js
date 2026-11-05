// Service worker: shows push notifications and opens the right chat when one is clicked.
// It deliberately has no fetch handler, so it never caches pages or API responses.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: 'Inbox', body: event.data ? event.data.text() : '' }
  }

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      // A teammate looking at the app already gets the in-app chime and bell, so skip the pop-up.
      if (windows.some((w) => w.focused && w.visibilityState === 'visible')) return
      await self.registration.showNotification(data.title || 'Inbox', {
        body: data.body || '',
        tag: data.tag,
        renotify: Boolean(data.tag),
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
        data: { url: data.url || '/inbox', approval: data.approval },
        // A held draft reply can be sent from here; anything with money only opens, so its amount is seen first.
        // Phones that don't show buttons (iPhone) open the approve screen on tap instead.
        actions: data.approval?.oneTap
          ? [
              { action: 'approve', title: 'Approve' },
              { action: 'open', title: 'Open' },
            ]
          : [],
      })
    })(),
  )
})

// Approve from the notification: the same request the app makes, signed in with the app's own cookie.
async function approveFromNotification(approval, url) {
  try {
    const res = await fetch(`/api/approvals/${approval.id}/approve`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Shop-Id': approval.shopId },
      body: '{}',
    })
    const body = await res.json().catch(() => ({}))
    // Signed out, or already handled by someone else: open the screen, which says what happened.
    if (!res.ok) return self.clients.openWindow(url)
    await self.registration.showNotification(body.done || 'Approved', {
      tag: `done:${approval.id}`,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      data: { url },
    })
  } catch {
    await self.clients.openWindow(url)
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.url || '/inbox', self.location.origin).href
  const approval = event.notification.data?.approval
  if (event.action === 'approve' && approval?.oneTap) {
    event.waitUntil(approveFromNotification(approval, url))
    return
  }
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin)
      if (open) {
        await open.focus()
        // The app listens for this and navigates without a full reload.
        open.postMessage({ type: 'open', url })
        return
      }
      await self.clients.openWindow(url)
    })(),
  )
})
