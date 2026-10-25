import type {
  CancelOrderBody,
  ConversationListItem,
  CreateProductBody,
  CreateWidgetInboxBody,
  CustomerProfile,
  InboxItem,
  MessageItem,
  OrderActionBody,
  OrderStatus,
  OrderView,
  ProductItem,
  SendMessageBody,
  UpdateContactBody,
  UpdateVariantBody,
} from '@omni/shared'
import { queryOptions } from '@tanstack/react-query'

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new ApiError(res.status, body?.error ?? `${res.status} ${res.statusText}`)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

// WebSocket events (useRealtime) trigger refetches; this slow poll is only a safety net.
const LIVE_INTERVAL_MS = 60_000

export const conversationsQuery = queryOptions({
  queryKey: ['conversations'],
  queryFn: () => request<ConversationListItem[]>('/conversations'),
  refetchInterval: LIVE_INTERVAL_MS,
})

export const messagesQuery = (conversationId: string) =>
  queryOptions({
    queryKey: ['conversations', conversationId, 'messages'],
    queryFn: () => request<MessageItem[]>(`/conversations/${conversationId}/messages`),
    refetchInterval: LIVE_INTERVAL_MS,
  })

export const sendMessage = (conversationId: string, body: SendMessageBody) =>
  request<{ id: string }>(`/conversations/${conversationId}/messages`, {
    method: 'POST',
    body: JSON.stringify(body),
  })

export const setAiEnabled = (conversationId: string, enabled: boolean) =>
  request<{ aiEnabled: boolean }>(`/conversations/${conversationId}/ai`, {
    method: 'POST',
    body: JSON.stringify({ enabled }),
  })

export const productsQuery = queryOptions({
  queryKey: ['products'],
  queryFn: () => request<ProductItem[]>('/products'),
})

export const createProduct = (body: CreateProductBody) =>
  request<ProductItem>('/products', { method: 'POST', body: JSON.stringify(body) })

export const updateVariant = (productId: string, variantId: string, body: UpdateVariantBody) =>
  request<ProductItem>(`/products/${productId}/variants/${variantId}`, { method: 'PATCH', body: JSON.stringify(body) })

export const deleteProduct = (productId: string) => request<void>(`/products/${productId}`, { method: 'DELETE' })

export const contactQuery = (contactId: string) =>
  queryOptions({
    queryKey: ['contacts', contactId],
    queryFn: () => request<CustomerProfile>(`/contacts/${contactId}`),
  })

export const updateContact = (contactId: string, body: UpdateContactBody) =>
  request<CustomerProfile>(`/contacts/${contactId}`, { method: 'PATCH', body: JSON.stringify(body) })

export const inboxesQuery = queryOptions({
  queryKey: ['inboxes'],
  queryFn: () => request<InboxItem[]>('/inboxes'),
})

export const createWidgetInbox = (body: CreateWidgetInboxBody) =>
  request<InboxItem>('/inboxes/widget', { method: 'POST', body: JSON.stringify(body) })

export const ordersQuery = (status?: OrderStatus) =>
  queryOptions({
    queryKey: ['orders', 'list', status ?? 'all'],
    queryFn: () => request<OrderView[]>(`/orders${status ? `?status=${status}` : ''}`),
    refetchInterval: LIVE_INTERVAL_MS,
  })

export const orderCountsQuery = queryOptions({
  queryKey: ['orders', 'counts'],
  queryFn: () => request<Partial<Record<OrderStatus, number>>>('/orders/counts'),
  refetchInterval: LIVE_INTERVAL_MS,
})

export const contactOrdersQuery = (contactId: string) =>
  queryOptions({
    queryKey: ['orders', 'contact', contactId],
    queryFn: () => request<OrderView[]>(`/orders?contactId=${contactId}`),
  })

export type OrderAction = 'confirm' | 'fulfill' | 'cancel'

export const updateOrderStatus = (orderId: string, action: OrderAction, body: OrderActionBody | CancelOrderBody) =>
  request<OrderView>(`/orders/${orderId}/${action}`, { method: 'POST', body: JSON.stringify(body) })
