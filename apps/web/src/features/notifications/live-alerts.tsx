import { attachmentLabel } from '@omni/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useEffect } from 'react'
import { useRealtimeEvents } from '@/context/realtime-provider'
import { useCurrentUser } from '@/hooks/use-current-user'
import { conversationCountsQuery, conversationQuery, notificationsQuery, workspaceQuery } from '@/lib/api'
import { playChime } from './chime'
import { describeNotification, notificationTarget } from './describe'
import { getNotificationPrefs } from './prefs'

/**
 * Sound and desktop pop-ups for things that need the signed-in teammate, plus the unread count in
 * the tab title. Renders nothing.
 */
export function LiveAlerts() {
  const queryClient = useQueryClient()
  const router = useRouter()
  const me = useCurrentUser()?.id
  const { data: counts } = useQuery(conversationCountsQuery('active'))
  const { data: workspace } = useQuery(workspaceQuery)

  const unread = counts?.unread ?? 0
  const shop = workspace?.name ?? 'Omnichannel'
  useEffect(() => {
    document.title = unread > 0 ? `(${unread > 99 ? '99+' : unread}) ${shop}` : shop
  }, [unread, shop])

  function alert(title: string, body: string, tag: string, open: () => void, viaPush = false) {
    const prefs = getNotificationPrefs()
    if (prefs.sound) playChime()
    // Pop-ups only while the app is in the background; in front, the sound and badges are enough.
    if (!prefs.desktop || document.visibilityState === 'visible') return
    // With push on, the service worker shows bell items, so the page must not show them twice.
    if (viaPush && prefs.push) return
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    const popup = new Notification(title, { body, tag, icon: '/icons/icon-192.png' })
    popup.onclick = () => {
      window.focus()
      open()
      popup.close()
    }
  }

  useRealtimeEvents(async (event) => {
    if (event.op !== 'insert' || !me) return

    if (event.table === 'notifications' && event.userId === me) {
      const list = await queryClient.fetchQuery(notificationsQuery)
      const item = list.items.find((n) => n.id === event.id)
      if (!item) return
      const { title, body } = describeNotification(item)
      alert(title, body, item.id, () => void router.navigate(notificationTarget(item)), true)
      return
    }

    if (event.table !== 'messages' || event.senderType !== 'contact' || !event.conversationId) return
    const { messages } = getNotificationPrefs()
    if (messages === 'none') return
    const viewing = router.state.location.pathname === `/inbox/${event.conversationId}`
    if (viewing && document.visibilityState === 'visible') return

    const conversation = await queryClient.fetchQuery({ ...conversationQuery(event.conversationId), staleTime: 0 })
    // "Needs me": chats assigned to me, and unassigned chats the AI is not answering.
    const needsMe = conversation.assignee?.id === me || (!conversation.assignee && !conversation.aiEnabled)
    if (messages === 'needs-me' && !needsMe) return

    const preview =
      conversation.lastMessage ||
      (conversation.lastMessageAttachment ? attachmentLabel(conversation.lastMessageAttachment) : 'New message')
    const conversationId = event.conversationId
    alert(conversation.contact.name ?? 'New customer', preview, conversationId, () => {
      void router.navigate({ to: '/inbox/$conversationId', params: { conversationId } })
    })
  })

  return null
}
