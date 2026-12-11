import type {
  Ability,
  AbilitySwitched,
  ActionTemplate,
  AddTeammateBody,
  AgentActivityPage,
  AgentFile,
  AgentFileRead,
  AgentId,
  AgentSummary,
  AgentsKnows,
  AgentsOverview,
  AgentTrials,
  AiChecksBody,
  AiDay,
  AiDayRun,
  AiDayStory,
  AiDecisionsBody,
  AiEachBody,
  AiEmbeddingBody,
  AiLimitBody,
  AiModelBody,
  AiMonthStatus,
  AiPermissions,
  AiPhotoBody,
  AiQuickSetupBody,
  AiResults,
  AiRunExplanation,
  AiSettings,
  AiTool,
  AiToolBody,
  AiToolCall,
  AiToolTestResult,
  AiUsageReport,
  AiVoiceBody,
  AllowChoice,
  AllowRule,
  AlwaysAllowKey,
  ApiTokenItem,
  ApprovalDetail,
  ApprovalItem,
  ApproveLearningBody,
  ArtifactCard,
  ArtifactDefinition,
  ArtifactItem,
  AssistantJob,
  applySetupBody,
  BookingItem,
  BroadcastAudience,
  BroadcastItem,
  BulkConversationsBody,
  CancelOrderBody,
  CannedResponseBody,
  CannedResponseItem,
  CatalogActivity,
  CatalogState,
  CatalogSyncRun,
  ChangeBatch,
  ChangeItem,
  ChangeRequest,
  ChatLinkBody,
  ChatLinkItem,
  ChatReview,
  CommentRule,
  CommentRuleBody,
  ConfirmOrderBody,
  ConnectEmailBody,
  ConnectedAppItem,
  ConnectMetaBody,
  ConnectorBody,
  ConnectorCall,
  ConnectorItem,
  ConsentEntry,
  ContactChat,
  ContactList,
  ContactListQuery,
  ConversationCounts,
  ConversationFilters,
  ConversationListItem,
  CopiedToShop,
  CourierSetting,
  CreateAgentBody,
  CreateBookingBody,
  CreateBroadcastBody,
  CreateContactBody,
  CreateFromRulesBody,
  CreateGoalBody,
  CreateOrderBody,
  CreateProductBody,
  CreateShopBody,
  CreateTemplateBody,
  CreateTestChatBody,
  CreateWidgetInboxBody,
  CustomerFieldBody,
  CustomerFieldItem,
  CustomerInsights,
  CustomerProfile,
  catalogSettingsBody,
  connectorSettingsBody,
  conversationHandlerBody,
  DiscountCode,
  DiscountCodeBody,
  DiscoveryMiss,
  DiscoveryPage,
  DiscoveryStats,
  ExpenseBody,
  FulfillOrderBody,
  GiveawayDraw,
  GoalItem,
  HandoverNote,
  ImportAgentBody,
  ImportContactsBody,
  ImportProductsBody,
  ImportSkillBody,
  InboxItem,
  InsightsRange,
  InspectorFixes,
  InspectorReport,
  JobDraftItem,
  KnowledgeSource,
  KnowledgeSourceDetail,
  KnowledgeVersion,
  LabelBody,
  LabelItem,
  LearnedSkill,
  Learning,
  LearningTrial,
  LedgerItem,
  LibraryAdded,
  LibraryItem,
  MarketBrief,
  MarketDismissReason,
  MarketIdea,
  MarketReport,
  MarketReportRow,
  MessageItem,
  MessageTemplate,
  MetaAppPublic,
  ModelPriceBody,
  MoneyOverview,
  MoneyPeriodKey,
  NotificationList,
  OnboardingStatus,
  OrderActionBody,
  OrderChangeBody,
  OrderChangePlan,
  OrderProfit,
  OrderStatus,
  OrdersSummary,
  OrderTagCount,
  OrderView,
  OwingCustomer,
  OwnerQuestion,
  PaymentMethodInput,
  PaymentSettings,
  PayoutDetail,
  PermissionMode,
  PhotoProductDraft,
  PickSheetBody,
  Playbook,
  PlaybookBody,
  PlaybookVersion,
  PointsCard,
  Post,
  PostAccount,
  PostAccountBody,
  PostBody,
  PostChannel,
  PostInsights,
  PostPhotoNote,
  PostRewriteMode,
  PracticePersonaId,
  PracticeResult,
  PriceSuggestion,
  ProductDetailsNext,
  ProductDetailsSuggestion,
  ProductItem,
  ProductsSummary,
  PurchaseOrderView,
  QualitySummary,
  REWRITE_MODE_IDS,
  ReferralOffer,
  ReportData,
  ReportDetail,
  ReportItem,
  ReportQuery,
  ReportSchedule,
  ReturnOrderBody,
  ReturnSummary,
  RevealSecretBody,
  ReviewItem,
  Revision,
  RevisionKind,
  RoutineBody,
  RoutineHealth,
  RoutineItem,
  RoutineRunItem,
  RoutinesState,
  RoutineTemplate,
  RuleDraft,
  RuleDraftBody,
  RulesReading,
  SalePageItem,
  SecurityEvent,
  SegmentRules,
  SendMessageBody,
  SendTemplateBody,
  SetupAnswers,
  SetupProposal,
  SheetPreview,
  ShopChange,
  ShopifyConnectBody,
  ShopSiteRead,
  ShopSummary,
  ShopTax,
  ShopTeammate,
  SignIn,
  SkillCheck,
  SkillCheckBody,
  SkillFile,
  SkillFileFlag,
  SkillFileRead,
  SocialCommentItem,
  SocialPost,
  StartTrialBody,
  StocktakeBody,
  SuggestChecksBody,
  SupplierBody,
  SupplierItem,
  SystemCheck,
  TablePage,
  TableQueryInput,
  TargetBody,
  TargetItem,
  TaskItem,
  TeamMember,
  TelegramStatus,
  TestChat,
  TestChatRunSummary,
  TestChatTurn,
  TestSource,
  ToCollectOrder,
  TodayData,
  TodayItem,
  TrackingBody,
  TrialShare,
  UndoResult,
  UpdateAiSettingsBody,
  UpdateBookingBody,
  UpdateContactBody,
  UpdateConversationBody,
  UpdateInboxBody,
  UpdateProductBody,
  UpdateVariantBody,
  UsageRange,
  updateAgentBody,
  VariantInput,
  WebhookBody,
  WebhookDeliveryItem,
  WebhookItem,
  WooConnectBody,
  WorkspaceSettings,
  webhookSettingsBody,
} from '@harbor/shared'
import { NEXT_PAGE_HEADER } from '@harbor/shared'
import { infiniteQueryOptions, keepPreviousData, type QueryClient, queryOptions } from '@tanstack/react-query'
import type { UIMessage } from 'ai'
import type { z } from 'zod'
import { getShopId } from './shop'

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The route's own error code, when it sent one ("CONFIRM_PASSWORD"). */
    readonly code?: string,
  ) {
    super(message)
  }
}

/** Route errors are strings; request validation errors are a ZodError whose message lists the issues. */
function errorMessage(error: string | { message?: string } | undefined) {
  if (typeof error === 'string' || !error?.message) return error as string | undefined
  try {
    const issues = JSON.parse(error.message) as { message?: string }[]
    return (
      issues
        .map((i) => i.message)
        .filter(Boolean)
        .join('. ') || undefined
    )
  } catch {
    return error.message
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await send(path, init)
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

/** One page of a list that loads more as you scroll, and the `before` for the page after it (null at the end). */
export type Page<T> = { items: T[]; next: string | null }

async function requestPage<T>(path: string): Promise<Page<T>> {
  const res = await send(path)
  return { items: (await res.json()) as T[], next: res.headers.get(NEXT_PAGE_HEADER) }
}

async function send(path: string, init?: RequestInit) {
  const shop = getShopId()
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      // FormData sets its own multipart content type with the boundary.
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(shop && { 'X-Shop-Id': shop }),
      ...init?.headers,
    },
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string | { message?: string }; code?: string } | null
    throw new ApiError(res.status, errorMessage(body?.error) ?? `${res.status} ${res.statusText}`, body?.code)
  }
  return res
}

// WebSocket events (useRealtime) trigger refetches; this slow poll is only a safety net.
const LIVE_INTERVAL_MS = 60_000

const toQuery = (params: Record<string, string | number | undefined>) => {
  const entries = Object.entries(params).flatMap(([k, v]) => (v === undefined || v === '' ? [] : [[k, String(v)]]))
  return entries.length ? `?${new URLSearchParams(entries)}` : ''
}

/** Chats per page of the inbox list, and messages per page of a chat. */
const INBOX_PAGE = 50
const CHAT_PAGE = 100

/** The inbox list, newest first, a page at a time as it scrolls. */
export const conversationListQuery = (filters: ConversationFilters) =>
  infiniteQueryOptions({
    queryKey: ['conversation-list', filters],
    queryFn: ({ pageParam }) =>
      requestPage<ConversationListItem>(
        `/conversations${toQuery({ ...filters, before: pageParam, limit: INBOX_PAGE })}`,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next ?? undefined,
    refetchInterval: LIVE_INTERVAL_MS,
    placeholderData: keepPreviousData,
  })

/** Just these chats as `filters` would list them now; chats left out no longer belong there. */
export const conversationsByIds = (filters: ConversationFilters, ids: string[]) =>
  request<ConversationListItem[]>(`/conversations${toQuery({ ...filters, ids: ids.join(',') })}`)

export const conversationCountsQuery = (status: NonNullable<ConversationFilters['status']> = 'active') =>
  queryOptions({
    queryKey: ['conversation-counts', status],
    queryFn: () => request<ConversationCounts>(`/conversations/counts?status=${status}`),
    refetchInterval: LIVE_INTERVAL_MS,
  })

/** A chat's latest quality check, for its banner. */
export const chatReviewQuery = (conversationId: string) =>
  queryOptions({
    queryKey: ['chat-review', conversationId],
    queryFn: () => request<ChatReview | null>(`/quality/conversations/${conversationId}`),
  })

/** The Inspector page: how the AI did over the last 7 or 30 days, and the flagged chats. */
/** The Inspector's report; with `skill`, only chats where the AI followed that skill. */
/** The Inspector's suggested fixes besides the weekly suggestions: hand-over reasons and skills with wrong answers. */
export const inspectorFixesQuery = (days: 7 | 30) =>
  queryOptions({
    queryKey: ['inspector', 'fixes', days],
    queryFn: () => request<InspectorFixes>(`/quality/fixes${toQuery({ days })}`),
  })
export const dismissFix = (key: string) =>
  request<{ ok: true }>('/quality/fixes/dismiss', { method: 'POST', body: JSON.stringify({ key }) })
export const inspectorQuery = (days: 7 | 30, skill?: string) =>
  queryOptions({
    queryKey: ['inspector', days, skill ?? null],
    queryFn: () => request<InspectorReport>(`/quality/inspector${toQuery({ days, skill })}`),
  })

export const qualitySummaryQuery = queryOptions({
  queryKey: ['quality-summary'],
  queryFn: () => request<QualitySummary>('/quality/summary'),
})

export const setReviewVerdict = (reviewId: string, verdict: 'done' | 'wrong') =>
  request<{ ok: true }>(`/quality/${reviewId}/verdict`, { method: 'POST', body: JSON.stringify({ verdict }) })

export const conversationQuery = (conversationId: string) =>
  queryOptions({
    queryKey: ['conversation', conversationId],
    queryFn: () => request<ConversationListItem>(`/conversations/${conversationId}`),
  })

/** A chat's messages, the newest page first; each next page is older. */
export const messagesQuery = (conversationId: string) =>
  infiniteQueryOptions({
    queryKey: ['messages', conversationId],
    queryFn: ({ pageParam }) =>
      requestPage<MessageItem>(
        `/conversations/${conversationId}/messages${toQuery({ before: pageParam, limit: CHAT_PAGE })}`,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next ?? undefined,
    refetchInterval: LIVE_INTERVAL_MS,
  })

/** Just these messages of a chat, as the thread shows them now. */
export const messagesByIds = (conversationId: string, ids: string[]) =>
  request<MessageItem[]>(`/conversations/${conversationId}/messages${toQuery({ ids: ids.join(',') })}`)

/** Each item once, in order: a list can shift while it pages, so one can land on two pages. */
export function uniqueById<T extends { id: string }>(items: T[]) {
  return [...new Map(items.map((item) => [item.id, item])).values()]
}

export const sendMessage = (conversationId: string, body: SendMessageBody) =>
  request<{ id: string }>(`/conversations/${conversationId}/messages`, {
    method: 'POST',
    body: JSON.stringify(body),
  })

/** A teammate's note: the AI follows it too, or stops. */
export const setNoteForAi = (conversationId: string, noteId: string, forAi: boolean) =>
  request<{ ok: true }>(`/conversations/${conversationId}/notes/${noteId}`, {
    method: 'PATCH',
    body: JSON.stringify({ forAi }),
  })

/** Who handles a chat: the sales agent, a teammate, or nobody (it waits in Needs you). */
export const setConversationHandler = (conversationId: string, body: z.input<typeof conversationHandlerBody>) =>
  request<{ id: string }>(`/conversations/${conversationId}/handler`, { method: 'POST', body: JSON.stringify(body) })
export const setAiEnabled = (conversationId: string, enabled: boolean) =>
  request<{ aiEnabled: boolean }>(`/conversations/${conversationId}/ai`, {
    method: 'POST',
    body: JSON.stringify({ enabled }),
  })

export const updateConversation = (conversationId: string, body: UpdateConversationBody) =>
  request<{ id: string }>(`/conversations/${conversationId}`, { method: 'PATCH', body: JSON.stringify(body) })

export const markConversationRead = (conversationId: string) =>
  request<void>(`/conversations/${conversationId}/read`, { method: 'POST' })

export const usersQuery = queryOptions({
  queryKey: ['users'],
  queryFn: () => request<TeamMember[]>('/users'),
  staleTime: 60_000,
})

export const labelsQuery = queryOptions({
  queryKey: ['labels'],
  queryFn: () => request<LabelItem[]>('/labels'),
  staleTime: 30_000,
})

export const createLabel = (body: LabelBody) =>
  request<LabelItem>('/labels', { method: 'POST', body: JSON.stringify(body) })

export const updateLabel = (id: string, body: Partial<LabelBody>) =>
  request<LabelItem>(`/labels/${id}`, { method: 'PATCH', body: JSON.stringify(body) })

export const deleteLabel = (id: string) => request<void>(`/labels/${id}`, { method: 'DELETE' })

export const cannedResponsesQuery = queryOptions({
  queryKey: ['canned-responses'],
  queryFn: () => request<CannedResponseItem[]>('/canned-responses'),
  staleTime: 30_000,
})

export const createCannedResponse = (body: CannedResponseBody) =>
  request<{ id: string }>('/canned-responses', { method: 'POST', body: JSON.stringify(body) })

export const updateCannedResponse = (id: string, body: Partial<CannedResponseBody>) =>
  request<{ id: string }>(`/canned-responses/${id}`, { method: 'PATCH', body: JSON.stringify(body) })

export const deleteCannedResponse = (id: string) => request<void>(`/canned-responses/${id}`, { method: 'DELETE' })

/** Refetches everything that shows conversations: the list, tab counts and thread headers. */
export function invalidateConversations(queryClient: QueryClient) {
  for (const key of ['conversation-list', 'conversation-counts', 'conversation']) {
    void queryClient.invalidateQueries({ queryKey: [key] })
  }
}

export const productsQuery = queryOptions({
  queryKey: ['products'],
  queryFn: () => request<ProductItem[]>('/products'),
})

/** One page of the Products table, filtered, searched and sorted on the server. */
export const productsTableQuery = (q: TableQueryInput, stock?: 'low' | 'out' | 'soon') =>
  queryOptions({
    queryKey: ['products', 'table', stock ?? 'all', q],
    queryFn: () =>
      request<TablePage<ProductItem>>(
        `/products/table?${new URLSearchParams({ q: JSON.stringify(q), ...(stock ? { stock } : {}) })}`,
      ),
    placeholderData: keepPreviousData,
  })

/** The Products page's headline numbers and tab counts, over the whole catalogue. */
export const productsSummaryQuery = queryOptions({
  queryKey: ['products', 'summary'],
  queryFn: () => request<ProductsSummary>('/products/summary'),
})

/** Photos the owner picked, sorted into products and drafted by the shop's photo model; nothing is saved. */
export const draftProductsFromPhotos = (images: string[]) =>
  request<PhotoProductDraft[]>('/products/drafts', { method: 'POST', body: JSON.stringify({ images }) })

export const createProduct = (body: CreateProductBody) =>
  request<ProductItem>('/products', { method: 'POST', body: JSON.stringify(body) })

/** A saved product, with the save's batch for its Undo when anything changed. */
type SavedProduct = ProductItem & { changeId?: string }

export const updateVariant = (productId: string, variantId: string, body: UpdateVariantBody) =>
  request<SavedProduct>(`/products/${productId}/variants/${variantId}`, { method: 'PATCH', body: JSON.stringify(body) })

export type StockMove = {
  id: string
  variant: string
  change: number
  stockAfter: number
  reason: string
  ref: string | null
  at: string
}

/** Every stock change of a product's options, newest first, with why. */
export const stockHistoryQuery = (productId: string) =>
  queryOptions({
    queryKey: ['products', productId, 'stock-history'],
    queryFn: () => request<StockMove[]>(`/products/${productId}/stock-history`),
  })

/** Which of the product's photos shows this option; null clears it. */
export const setVariantPhoto = (productId: string, variantId: string, image: string | null) =>
  request<ProductItem>(`/products/${productId}/variants/${variantId}/photo`, {
    method: 'PUT',
    body: JSON.stringify({ image }),
  })

export const deleteProduct = (productId: string) => request<void>(`/products/${productId}`, { method: 'DELETE' })

/** Details the AI suggests for a product from its words and photo; nothing is saved. */
export const suggestProductDetails = (productId: string) =>
  request<ProductDetailsSuggestion>(`/products/${productId}/details/suggest`, { method: 'POST' })
/** The next product for sale with no details yet, after the ones skipped. */
export const productDetailsNextQuery = (skip: string[]) =>
  queryOptions({
    queryKey: ['products', 'details-next', skip],
    queryFn: () =>
      request<ProductDetailsNext>(`/products/details/next${toQuery({ skip: skip.join(',') || undefined })}`),
  })
export const updateProduct = (productId: string, body: UpdateProductBody) =>
  request<SavedProduct>(`/products/${productId}`, { method: 'PATCH', body: JSON.stringify(body) })

export const createVariant = (productId: string, body: VariantInput) =>
  request<ProductItem>(`/products/${productId}/variants`, { method: 'POST', body: JSON.stringify(body) })

export const deleteVariant = (productId: string, variantId: string) =>
  request<ProductItem>(`/products/${productId}/variants/${variantId}`, { method: 'DELETE' })
/** One approval's or one save's changes: whether it's undone, for its Undo or Redo. */
export const changeBatchQuery = (batchId: string) =>
  queryOptions({
    queryKey: ['changes', 'batch', batchId],
    queryFn: () => request<ChangeBatch>(`/changes/${batchId}`),
    retry: false,
  })

/** A product's changes in the last 7 days, newest first. */
export const productChangesQuery = (productId: string) =>
  queryOptions({
    queryKey: ['changes', 'product', productId],
    queryFn: () => request<ChangeItem[]>(`/changes?product=${productId}`),
  })

/** Puts a batch back as it was (or only `ids` of it); undoing an undo is Redo. */
export const undoChange = (batchId: string, ids?: string[]) =>
  request<UndoResult>(`/changes/${batchId}/undo`, { method: 'POST', body: JSON.stringify({ ids }) })

/** What an order made after its items' costs (people who see the shop's money). */
export const orderProfitQuery = (orderId: string) =>
  queryOptions({
    queryKey: ['orders', orderId, 'profit'],
    queryFn: () => request<OrderProfit>(`/orders/${orderId}/profit`),
  })

/** What each size cost the shop, by variant id (owners and admins). */
export const variantCostsQuery = (productId: string) =>
  queryOptions({
    queryKey: ['products', productId, 'costs'],
    queryFn: () => request<Record<string, number | null>>(`/products/${productId}/costs`),
  })
export const saveVariantCost = (productId: string, variantId: string, cost: number | null) =>
  request<Record<string, number | null>>(`/products/${productId}/variants/${variantId}/cost`, {
    method: 'PUT',
    body: JSON.stringify({ cost }),
  })

/** A file for the assistant (Excel, CSV, PDF or an image); its sandbox gets a copy when the message is sent. */
/** The shop's connectors (MCP servers) with their tools and how they're used. */
export const connectorsQuery = queryOptions({
  queryKey: ['connectors'],
  queryFn: () => request<ConnectorItem[]>('/connectors'),
})
export const connectorCallsQuery = (id: string) =>
  queryOptions({
    queryKey: ['connectors', id, 'calls'],
    queryFn: () => request<ConnectorCall[]>(`/connectors/${id}/calls`),
  })
export const createConnector = (body: ConnectorBody) =>
  request<ConnectorItem>('/connectors', { method: 'POST', body: JSON.stringify(body) })
export const updateConnector = (id: string, body: ConnectorBody) =>
  request<ConnectorItem>(`/connectors/${id}`, { method: 'PUT', body: JSON.stringify(body) })
export const changeConnector = (id: string, body: z.input<typeof connectorSettingsBody>) =>
  request<ConnectorItem>(`/connectors/${id}`, { method: 'PATCH', body: JSON.stringify(body) })
export const refreshConnector = (id: string) => request<ConnectorItem>(`/connectors/${id}/refresh`, { method: 'POST' })
export const deleteConnector = (id: string) => request<void>(`/connectors/${id}`, { method: 'DELETE' })

/** Where the shop sends its events (outgoing webhooks), each with its delivery log. */
export const webhooksQuery = queryOptions({
  queryKey: ['webhooks'],
  queryFn: () => request<WebhookItem[]>('/webhooks'),
})
export const webhookDeliveriesQuery = (id: string) =>
  queryOptions({
    queryKey: ['webhooks', id, 'deliveries'],
    queryFn: () => request<WebhookDeliveryItem[]>(`/webhooks/${id}/deliveries`),
    // Retries and a test land within seconds; keep the log fresh while it's open.
    refetchInterval: 5000,
  })
export const createWebhook = (body: WebhookBody) =>
  request<WebhookItem>('/webhooks', { method: 'POST', body: JSON.stringify(body) })
export const updateWebhook = (id: string, body: WebhookBody) =>
  request<WebhookItem>(`/webhooks/${id}`, { method: 'PUT', body: JSON.stringify(body) })
export const changeWebhook = (id: string, body: z.input<typeof webhookSettingsBody>) =>
  request<WebhookItem>(`/webhooks/${id}`, { method: 'PATCH', body: JSON.stringify(body) })
export const deleteWebhook = (id: string) => request<void>(`/webhooks/${id}`, { method: 'DELETE' })
export const webhookSecret = (id: string) => request<{ secret: string }>(`/webhooks/${id}/secret`)
export const testWebhook = (id: string) => request<WebhookDeliveryItem>(`/webhooks/${id}/test`, { method: 'POST' })
export const resendDelivery = (id: string, deliveryId: string) =>
  request<WebhookDeliveryItem>(`/webhooks/${id}/deliveries/${deliveryId}/resend`, { method: 'POST' })

/** The Products connector (Google Sheets): whether it can connect, and the shop's connection. Polled while syncing. */
export const catalogSourceQuery = queryOptions({
  queryKey: ['catalog-source'],
  queryFn: () => request<CatalogState>('/catalog-source'),
  refetchInterval: (q) => (q.state.data?.source?.syncing ? 2000 : false),
})
export const catalogRunsQuery = queryOptions({
  queryKey: ['catalog-source', 'runs'],
  queryFn: () => request<CatalogSyncRun[]>('/catalog-source/runs'),
})
export const catalogActivityQuery = (kind: string) =>
  queryOptions({
    queryKey: ['catalog-source', 'activity', kind],
    queryFn: () => request<CatalogActivity>(`/catalog-source/activity${kind === 'all' ? '' : `?kind=${kind}`}`),
  })
/** Home's shop side: unmet demand, what customers talked about, today's bookings, the month's target. */
export const todayQuery = queryOptions({
  queryKey: ['today'],
  queryFn: () => request<TodayData>('/today'),
  refetchInterval: 60_000,
})

/**
 * Needs you: the one ranked list of what waits on this person. Home, the nav badge and the Ask panel all read this
 * key, so their counts always match.
 */
export const needsQuery = queryOptions({
  queryKey: ['needs'],
  queryFn: () => request<TodayItem[]>('/today/needs'),
  refetchInterval: 60_000,
})
/** "Looks fine" on a reply the checks stopped. */
export const markStoppedFine = (id: string) => request<{ ok: true }>(`/today/stopped/${id}/fine`, { method: 'POST' })

export const aiDayQuery = (days: number, tz: string) =>
  queryOptions({
    queryKey: ['ai-day', days, tz],
    queryFn: () => request<AiDay>(`/ai-day?days=${days}&tz=${encodeURIComponent(tz)}`),
    refetchInterval: 60_000,
  })
export const aiDayStoryQuery = (conversationId: string, days: number, tz: string) =>
  queryOptions({
    queryKey: ['ai-day', 'story', conversationId, days, tz],
    queryFn: () => request<AiDayStory>(`/ai-day/chat/${conversationId}?days=${days}&tz=${encodeURIComponent(tz)}`),
  })
/** One routine run for the AI's day side panel: steps, where it stopped, what it changed. */
export const aiDayRunQuery = (runId: string) =>
  queryOptions({
    queryKey: ['ai-day', 'run', runId],
    queryFn: () => request<AiDayRun>(`/ai-day/run/${runId}`),
  })
export const signInsQuery = queryOptions({
  queryKey: ['sign-ins'],
  queryFn: () => request<SignIn[]>('/security/sessions'),
})
export const signOutDevice = (id: string) => request<{ ok: true }>(`/security/sessions/${id}`, { method: 'DELETE' })
export const signOutOtherDevices = () => request<{ ok: true }>('/security/sessions/sign-out-others', { method: 'POST' })
export const securityEventsQuery = queryOptions({
  queryKey: ['security-events'],
  queryFn: () => request<SecurityEvent[]>('/security/events'),
})
export const confirmPassword = (password: string) =>
  request<{ ok: true }>('/secrets/confirm', { method: 'POST', body: JSON.stringify({ password }) })
export const revealSecret = (body: RevealSecretBody) =>
  request<{ value: string }>('/secrets/reveal', { method: 'POST', body: JSON.stringify(body) })
/** The activity feed, 50 lines a page: older pages ask with `before` = the last line's time. */
export const catalogActivityPages = (kind: string) =>
  infiniteQueryOptions({
    queryKey: ['catalog-source', 'activity', kind, 'pages'],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      request<CatalogActivity>(
        `/catalog-source/activity?${new URLSearchParams({ ...(kind === 'all' ? {} : { kind }), ...(pageParam ? { before: pageParam } : {}) })}`,
      ),
    getNextPageParam: (last) => (last.more ? (last.events.at(-1)?.createdAt ?? undefined) : undefined),
  })
export const previewWooStore = (body: WooConnectBody) =>
  request<SheetPreview>('/catalog-source/woo/preview', { method: 'POST', body: JSON.stringify(body) })
export const connectWooStore = (body: WooConnectBody) =>
  request<CatalogState>('/catalog-source/woo', { method: 'PUT', body: JSON.stringify(body) })
export const previewShopifyStore = (body: ShopifyConnectBody) =>
  request<SheetPreview>('/catalog-source/shopify/preview', { method: 'POST', body: JSON.stringify(body) })
export const connectShopifyStore = (body: ShopifyConnectBody) =>
  request<CatalogState>('/catalog-source/shopify', { method: 'PUT', body: JSON.stringify(body) })
export const previewSheetLink = (url: string) =>
  request<SheetPreview>('/catalog-source/link/preview', { method: 'POST', body: JSON.stringify({ url }) })
export const connectSheetLink = (url: string) =>
  request<CatalogState>('/catalog-source/link', { method: 'PUT', body: JSON.stringify({ url }) })
/** Full-page address that starts Connect with Google. */
export const GOOGLE_CONNECT_URL = '/api/catalog-source/google/start'
export const googlePickerConfig = () =>
  request<{ accessToken: string; apiKey: string; appId: string }>('/catalog-source/google/picker')
export const previewGoogleSheet = (body: PickSheetBody) =>
  request<SheetPreview>('/catalog-source/google/preview', { method: 'POST', body: JSON.stringify(body) })
export const pickGoogleSheet = (body: PickSheetBody) =>
  request<CatalogState>('/catalog-source/sheet', { method: 'PUT', body: JSON.stringify(body) })
export const changeCatalogSettings = (body: z.input<typeof catalogSettingsBody>) =>
  request<CatalogState>('/catalog-source', { method: 'PATCH', body: JSON.stringify(body) })
export const syncSheet = () => request<CatalogState>('/catalog-source/sync', { method: 'POST' })
export const disconnectSheet = () => request<void>('/catalog-source', { method: 'DELETE' })
/** Uses a saved, switched-off products source again. */
export const switchCatalogSource = (id: string) =>
  request<CatalogState>(`/catalog-source/switch/${id}`, { method: 'POST' })
/** Deletes a saved products source and its keys. */
export const removeCatalogSource = (id: string) =>
  request<void>(`/catalog-source?${new URLSearchParams({ id })}`, { method: 'DELETE' })

/** The teammate's own chats with the operations agent, newest first. */
export const assistantChatsQuery = queryOptions({
  queryKey: ['assistant-chats'],
  queryFn: () => request<{ id: string; title: string; updatedAt: string; pinned: boolean }[]>('/ai/assistant/chats'),
})
export const fetchAssistantChat = (id: string) =>
  request<{ id: string; messages: UIMessage[]; agentKey: string }>(`/ai/assistant/chats/${id}`)
/** A saved chat, or null for one not started yet. One definition for everything that shows it, so they agree. */
export const assistantChatQuery = (id: string) =>
  queryOptions({
    queryKey: ['assistant-chat', id],
    queryFn: () =>
      fetchAssistantChat(id).catch((err) =>
        err instanceof ApiError && err.status === 404 ? null : Promise.reject(err),
      ),
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
/** The background jobs the assistant handed off from a chat. */
export const fetchAssistantJobs = (id: string) => request<AssistantJob[]>(`/ai/assistant/chats/${id}/jobs`)
/** The owner's Stop on a job card. */
export const stopAssistantJob = (chatId: string, jobId: string) =>
  request<void>(`/ai/assistant/chats/${chatId}/jobs/${jobId}/stop`, { method: 'POST' })
export const pinAssistantChat = (id: string, pinned: boolean) =>
  request<void>(`/ai/assistant/chats/${id}`, { method: 'PATCH', body: JSON.stringify({ pinned }) })
export const deleteAssistantChat = (id: string) => request<void>(`/ai/assistant/chats/${id}`, { method: 'DELETE' })
/**
 * The teammate's background jobs (each from one of their chats) and the shop's routine runs: the marks on chats in
 * Assistant, a hand-off's card in its chat, and the nav's live dots. Kept fresh while any is running.
 */
export const tasksQuery = queryOptions({
  queryKey: ['tasks'],
  queryFn: () => request<TaskItem[]>('/ai/tasks'),
  // The Assistant page hears changes live (/ai/tasks/stream); polling covers everywhere else.
  refetchInterval: (query) => (query.state.data?.some((t) => t.status === 'running') ? 15_000 : 30_000),
})

/** Approve or Decline the change a background task waits on. */
export const answerTask = (taskId: string, answer: { approved: boolean; reason?: string }) =>
  request<void>(`/ai/tasks/${taskId}/answer`, { method: 'POST', body: JSON.stringify(answer) })

/** Ends the chat's reply on the server too: closing the stream alone doesn't stop the assistant. */
export const stopAssistantChat = (id: string) => request<void>(`/ai/assistant/chats/${id}/stop`, { method: 'POST' })

/** A message sent while the reply is still being written: it reads it at its next step. 409 once it has finished. */
export const addToAssistantReply = (id: string, text: string) =>
  request<void>(`/ai/assistant/chats/${id}/add`, { method: 'POST', body: JSON.stringify({ text }) })

export function uploadAssistantFile(file: File) {
  const body = new FormData()
  body.append('file', file)
  return request<{ path: string; name: string; mediaType: string }>('/ai/assistant/files', { method: 'POST', body })
}

/** Uploads one product photo and returns its /uploads path. */
export function uploadImage(file: File) {
  const body = new FormData()
  body.append('file', file)
  return request<{ path: string }>('/uploads', { method: 'POST', body })
}

/** Uploads a document, audio or video a teammate sends in a reply. */
export function uploadFile(file: File) {
  const body = new FormData()
  body.append('file', file)
  return request<{ path: string; name: string; kind: string }>('/uploads/file', { method: 'POST', body })
}

export const templatesQuery = queryOptions({
  queryKey: ['templates'],
  queryFn: () => request<{ items: MessageTemplate[] }>('/templates'),
})

export const syncTemplates = () => request<{ synced: number }>('/templates/sync', { method: 'POST' })

export const createTemplate = (body: CreateTemplateBody) =>
  request<{ id: string; status: string }>('/templates', { method: 'POST', body: JSON.stringify(body) })

export const deleteTemplate = (id: string) => request<{ ok: true }>(`/templates/${id}`, { method: 'DELETE' })

export const sendTemplate = (conversationId: string, body: SendTemplateBody) =>
  request<{ id: string }>(`/conversations/${conversationId}/template`, { method: 'POST', body: JSON.stringify(body) })

export const notificationsQuery = queryOptions({
  queryKey: ['notifications'],
  queryFn: () => request<NotificationList>('/notifications'),
})

/** Marks the given notifications read, or all of them. */
export const markNotificationsRead = (ids?: string[]) =>
  request<{ ok: true }>('/notifications/read', { method: 'POST', body: JSON.stringify({ ids }) })

export const shopPageClicksQuery = queryOptions({
  queryKey: ['workspace', 'shop-page-clicks'],
  queryFn: () => request<Record<string, number>>('/workspace/shop-page/clicks'),
})

export const workspaceQuery = queryOptions({
  queryKey: ['workspace'],
  queryFn: () => request<WorkspaceSettings>('/workspace'),
  staleTime: 5 * 60_000,
})

export const updateWorkspace = (body: Partial<WorkspaceSettings>) =>
  request<WorkspaceSettings>('/workspace', { method: 'PATCH', body: JSON.stringify(body) })

export const segmentRulesQuery = queryOptions({
  queryKey: ['segment-rules'],
  queryFn: () => request<SegmentRules>('/contacts/segment-rules'),
})

export const saveSegmentRules = (body: SegmentRules) =>
  request<SegmentRules>('/contacts/segment-rules', { method: 'PUT', body: JSON.stringify(body) })

/** One page of the customers table: the group tab plus the table's search, sort, filters and page. */
export const contactsQuery = ({ segment, table }: ContactListQuery) =>
  queryOptions({
    queryKey: ['contacts', 'list', segment ?? 'all', table],
    queryFn: () =>
      request<ContactList>(`/contacts?${new URLSearchParams({ segment: segment ?? 'all', t: JSON.stringify(table) })}`),
    placeholderData: keepPreviousData,
  })

export const createContact = (body: CreateContactBody) =>
  request<{ id: string }>('/contacts', { method: 'POST', body: JSON.stringify(body) })

export const importContacts = (body: ImportContactsBody) =>
  request<{ created: number; updated: number; skipped: { row: number; reason: string }[] }>('/contacts/import', {
    method: 'POST',
    body: JSON.stringify(body),
  })

export const deleteContact = (contactId: string) =>
  request<{ ok: true }>(`/contacts/${contactId}`, { method: 'DELETE' })

export const broadcastsQuery = queryOptions({
  queryKey: ['broadcasts'],
  queryFn: () => request<BroadcastItem[]>('/broadcasts'),
  // Delivery counts move as WhatsApp reports back.
  refetchInterval: 10_000,
})

export const audienceCountQuery = (audience: BroadcastAudience) =>
  queryOptions({
    queryKey: ['broadcasts', 'audience', audience],
    queryFn: () =>
      request<{ count: number; capped: number }>('/broadcasts/audience', {
        method: 'POST',
        body: JSON.stringify(audience),
      }),
  })

export const createBroadcast = (body: CreateBroadcastBody) =>
  request<{ id: string }>('/broadcasts', { method: 'POST', body: JSON.stringify(body) })

export const cancelBroadcast = (id: string) => request<{ ok: true }>(`/broadcasts/${id}/cancel`, { method: 'POST' })
/** Sends a finished broadcast again to the customers it failed to reach. */
export const retryFailedBroadcast = (id: string) =>
  request<{ id: string; count: number }>(`/broadcasts/${id}/retry-failed`, { method: 'POST' })

export const contactQuery = (contactId: string) =>
  queryOptions({
    queryKey: ['contacts', contactId],
    queryFn: () => request<CustomerProfile>(`/contacts/${contactId}`),
  })

export const contactInsightsQuery = (contactId: string) =>
  queryOptions({
    queryKey: ['contacts', contactId, 'insights'],
    queryFn: () => request<CustomerInsights | null>(`/contacts/${contactId}/insights`),
  })

export const contactChatsQuery = (contactId: string) =>
  queryOptions({
    queryKey: ['contacts', contactId, 'chats'],
    queryFn: () => request<ContactChat[]>(`/contacts/${contactId}/chats`),
  })

export const updateContact = (contactId: string, body: UpdateContactBody) =>
  request<CustomerProfile>(`/contacts/${contactId}`, { method: 'PATCH', body: JSON.stringify(body) })

export const inboxesQuery = queryOptions({
  queryKey: ['inboxes'],
  queryFn: () => request<InboxItem[]>('/inboxes'),
})

export const updateInbox = (inboxId: string, body: UpdateInboxBody) =>
  request<InboxItem>(`/inboxes/${inboxId}`, { method: 'PATCH', body: JSON.stringify(body) })

export const createWidgetInbox = (body: CreateWidgetInboxBody) =>
  request<InboxItem>('/inboxes/widget', { method: 'POST', body: JSON.stringify(body) })

export const updateWidgetInbox = (inboxId: string, body: CreateWidgetInboxBody) =>
  request<InboxItem>(`/inboxes/${inboxId}/widget`, { method: 'PUT', body: JSON.stringify(body) })

export const ordersQuery = (status?: OrderStatus) =>
  queryOptions({
    queryKey: ['orders', 'list', status ?? 'all'],
    queryFn: () => request<OrderView[]>(`/orders${status ? `?status=${status}` : ''}`),
    refetchInterval: LIVE_INTERVAL_MS,
  })

/** One page of the Orders table, filtered, searched and sorted on the server. Old rows stay while the next load. */
export const ordersTableQuery = (q: TableQueryInput, status?: OrderStatus) =>
  queryOptions({
    queryKey: ['orders', 'table', status ?? 'all', q],
    queryFn: () =>
      request<TablePage<OrderView, Record<string, number>>>(
        `/orders/table?${new URLSearchParams({ q: JSON.stringify(q), ...(status ? { status } : {}) })}`,
      ),
    placeholderData: keepPreviousData,
    refetchInterval: LIVE_INTERVAL_MS,
  })

/** Tags in use on orders, most used first. */
export const orderTagsQuery = queryOptions({
  queryKey: ['orders', 'tags'],
  queryFn: () => request<OrderTagCount[]>('/orders/tags'),
})

export const setOrderTags = (id: string, tags: string[]) =>
  request<OrderView>(`/orders/${id}/tags`, { method: 'PUT', body: JSON.stringify({ tags }) })

/** The Orders page's headline numbers and tab counts, over every order. */
export const ordersSummaryQuery = queryOptions({
  queryKey: ['orders', 'summary'],
  queryFn: () => request<OrdersSummary>('/orders/summary'),
  refetchInterval: LIVE_INTERVAL_MS,
})

/** One order by its number, for a link that opens an order not on the current page. */
export const orderByNumberQuery = (number: number | undefined) =>
  queryOptions({
    queryKey: ['orders', 'number', number],
    queryFn: async () => (await request<OrderView[]>(`/orders?number=${number}`))[0] ?? null,
    enabled: Boolean(number),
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

export const updateOrderStatus = (
  orderId: string,
  action: OrderAction,
  body: OrderActionBody | CancelOrderBody | ConfirmOrderBody | FulfillOrderBody,
) => request<OrderView>(`/orders/${orderId}/${action}`, { method: 'POST', body: JSON.stringify(body) })
export const setOrderTracking = (orderId: string, body: TrackingBody) =>
  request<OrderView>(`/orders/${orderId}/tracking`, { method: 'PUT', body: JSON.stringify(body) })

export const markOrderPaid = (orderId: string) => request<OrderView>(`/orders/${orderId}/paid`, { method: 'POST' })
/** Sold on credit: the day (YYYY-MM-DD) the customer said they'd pay by; null takes it off. */
export const setOrderPayBy = (orderId: string, payBy: string | null) =>
  request<OrderView>(`/orders/${orderId}/pay-by`, { method: 'PUT', body: JSON.stringify({ payBy }) })
export const markOrderDelivered = (orderId: string) =>
  request<OrderView>(`/orders/${orderId}/delivered`, { method: 'POST' })
export const markOrderReturned = (orderId: string, body: ReturnOrderBody) =>
  request<OrderView>(`/orders/${orderId}/returned`, { method: 'POST', body: JSON.stringify(body) })

export const moneyQuery = (period: MoneyPeriodKey) =>
  queryOptions({
    queryKey: ['money', period],
    queryFn: () => request<MoneyOverview>(`/money?period=${period}`),
    placeholderData: keepPreviousData,
  })

export const toCollectQuery = (source: string) =>
  queryOptions({
    queryKey: ['money', 'to-collect', source],
    queryFn: () => request<ToCollectOrder[]>(`/money/to-collect?source=${encodeURIComponent(source)}`),
  })

/** Every customer who owes the shop, most owed first. */
export const customersOweQuery = () =>
  queryOptions({
    queryKey: ['money', 'customers-owe'],
    queryFn: () => request<OwingCustomer[]>('/money/customers-owe'),
  })

/** The AI reminds each picked customer once, in their chat; who was skipped comes back with why. */
export const remindCustomers = (contactIds: string[]) =>
  request<{ reminded: string[]; skipped: { name: string; why: string }[] }>('/money/remind', {
    method: 'POST',
    body: JSON.stringify({ contactIds }),
  })

export const payoutQuery = (id: string) =>
  queryOptions({ queryKey: ['money', 'payout', id], queryFn: () => request<PayoutDetail>(`/money/payouts/${id}`) })

/** "Was this helpful?" on or off. */
export const askRatingQuery = queryOptions({
  queryKey: ['reports', 'ask-rating'],
  queryFn: () => request<{ ask: boolean }>('/reports/ai/ask-rating'),
})
export const saveAskRating = (ask: boolean) =>
  request<{ ask: boolean }>('/reports/ai/ask-rating', { method: 'PUT', body: JSON.stringify({ ask }) })
/** Reports › AI results: six months of what the AI did on its own. */
export const aiResultsQuery = queryOptions({
  queryKey: ['reports', 'ai'],
  queryFn: () => request<AiResults>('/reports/ai'),
})
export const reportQuery = (params: ReportQuery) =>
  queryOptions({
    queryKey: ['reports', params],
    queryFn: () => request<ReportData>(`/reports${toQuery(params)}`),
    placeholderData: (previous) => previous,
    refetchInterval: LIVE_INTERVAL_MS,
  })

/** Reports saved from the Assistant chat (Reports › Your reports). */
export const savedReportsQuery = queryOptions({
  queryKey: ['saved-reports'],
  queryFn: () => request<ReportItem[]>('/reports/saved'),
  refetchInterval: (q) => (q.state.data?.some((r) => r.lastRun?.status === 'running') ? 2000 : LIVE_INTERVAL_MS),
})

/** One saved report with its runs; read again every two seconds while one runs. */
export const savedReportQuery = (id: string) =>
  queryOptions({
    queryKey: ['saved-reports', id],
    queryFn: () => request<ReportDetail>(`/reports/saved/${id}`),
    refetchInterval: (q) => (q.state.data?.lastRun?.status === 'running' ? 2000 : false),
  })

/** The Save button on an answer in the chat. */
export const saveReport = (body: { chat: string; toolCallId: string; title: string }) =>
  request<{ id: string }>('/reports/saved', { method: 'POST', body: JSON.stringify(body) })

export const runSavedReport = (id: string) => request<{ runId: string }>(`/reports/saved/${id}/run`, { method: 'POST' })

export const deleteSavedReport = (id: string) => request<void>(`/reports/saved/${id}`, { method: 'DELETE' })

/** A 30-day link to one report file, for someone outside the shop. */
export const shareReportFile = (name: string, download: string) =>
  request<{ url: string; expiresAt: string }>(`/reports/saved/files/${name}/share`, {
    method: 'POST',
    body: JSON.stringify({ download }),
  })

/** Schedule on a saved report's page; null stops it running by itself. */
export const scheduleSavedReport = (id: string, schedule: ReportSchedule | null) =>
  request<{ ok: true }>(`/reports/saved/${id}/schedule`, { method: 'PUT', body: JSON.stringify({ schedule }) })

export const aiSettingsQuery = queryOptions({
  queryKey: ['ai-settings'],
  queryFn: () => request<AiSettings>('/ai/settings'),
})

export const updateAiSettings = (body: UpdateAiSettingsBody) =>
  request<AiSettings>('/ai/settings', { method: 'PATCH', body: JSON.stringify(body) })

export const saveAiModel = (body: AiModelBody) =>
  request<AiSettings>('/ai/model', { method: 'PUT', body: JSON.stringify(body) })

export const testAiModel = (body: AiModelBody) =>
  request<{ ok: true; reply: string } | { ok: false; error: string }>('/ai/model/test', {
    method: 'POST',
    body: JSON.stringify(body),
  })

export const aiUsageQuery = (range: UsageRange) =>
  queryOptions({
    queryKey: ['ai-usage', range],
    queryFn: () => request<AiUsageReport>(`/ai/usage${toQuery({ range })}`),
    placeholderData: (previous) => previous,
    refetchInterval: LIVE_INTERVAL_MS,
  })

export const saveAiLimit = (body: AiLimitBody) =>
  request<AiMonthStatus>('/ai/usage/limit', { method: 'PUT', body: JSON.stringify(body) })

export const saveModelPrice = (body: ModelPriceBody) =>
  request<{ ok: true }>('/ai/usage/price', { method: 'PUT', body: JSON.stringify(body) })

export const knowledgeQuery = queryOptions({
  queryKey: ['knowledge'],
  queryFn: () => request<KnowledgeSource[]>('/knowledge'),
})

export const knowledgeSourceQuery = (id: string) =>
  queryOptions({
    queryKey: ['knowledge', id],
    queryFn: () => request<KnowledgeSourceDetail>(`/knowledge/${id}`),
  })

export const knowledgeVersionsQuery = (id: string) =>
  queryOptions({
    queryKey: ['knowledge', id, 'versions'],
    queryFn: () => request<KnowledgeVersion[]>(`/knowledge/${id}/versions`),
  })

export const restoreKnowledge = (id: string, versionId: string) =>
  request<KnowledgeSource>(`/knowledge/${id}/restore/${versionId}`, { method: 'POST' })

export const addKnowledgeText = (body: { title: string; content: string; endsOn?: string | null }) =>
  request<KnowledgeSource>('/knowledge', { method: 'POST', body: JSON.stringify(body) })

export const addKnowledgeUrl = (url: string, endsOn?: string | null) =>
  request<KnowledgeSource>('/knowledge/url', { method: 'POST', body: JSON.stringify({ url, endsOn }) })

export function addKnowledgeFile(file: File, endsOn?: string | null) {
  const body = new FormData()
  body.append('file', file)
  if (endsOn) body.append('endsOn', endsOn)
  return request<KnowledgeSource>('/knowledge/file', { method: 'POST', body })
}

export const updateKnowledge = (
  id: string,
  body: { title?: string; content?: string; enabled?: boolean; public?: boolean; endsOn?: string | null },
) => request<KnowledgeSource>(`/knowledge/${id}`, { method: 'PATCH', body: JSON.stringify(body) })

export const refreshKnowledge = (id: string) => request<KnowledgeSource>(`/knowledge/${id}/refresh`, { method: 'POST' })

export const deleteKnowledge = (id: string) => request<{ ok: true }>(`/knowledge/${id}`, { method: 'DELETE' })

export const createOrder = (body: CreateOrderBody) =>
  request<OrderView>('/orders', { method: 'POST', body: JSON.stringify(body) })

/** What a teammate's edit would change, worked out on the server; nothing is saved. */
export const previewOrderChange = (id: string, body: OrderChangeBody) =>
  request<OrderChangePlan>(`/orders/${id}/change/preview`, { method: 'POST', body: JSON.stringify(body) })

export const changeOrder = (id: string, body: OrderChangeBody) =>
  request<OrderView>(`/orders/${id}/change`, { method: 'POST', body: JSON.stringify(body) })

export const connectEmail = (body: ConnectEmailBody) =>
  request<InboxItem>('/inboxes/email', { method: 'POST', body: JSON.stringify(body) })

export const disconnectInbox = (inboxId: string) =>
  request<InboxItem>(`/inboxes/${inboxId}/disconnect`, { method: 'POST' })

export const setMyStatus = (status: 'online' | 'away') =>
  request<{ status: 'online' | 'away' }>('/me/status', { method: 'PUT', body: JSON.stringify({ status }) })

export const commentRulesQuery = queryOptions({
  queryKey: ['comment-rules'],
  queryFn: () => request<CommentRule[]>('/comments/rules'),
})

/** A teammate's public reply under a comment, posted as the Page or account. */
export const replyToComment = (id: string, text: string) =>
  request<{ ok: true }>(`/comments/${id}/reply`, { method: 'POST', body: JSON.stringify({ text }) })

export const hideComment = (id: string, hidden: boolean) =>
  request<{ ok: true }>(`/comments/${id}/hide`, { method: 'POST', body: JSON.stringify({ hidden }) })

export const recentCommentsQuery = queryOptions({
  queryKey: ['comments'],
  queryFn: () => request<SocialCommentItem[]>('/comments'),
  refetchInterval: LIVE_INTERVAL_MS,
})

export const socialPostsQuery = (channel: 'instagram' | 'messenger') =>
  queryOptions({
    queryKey: ['social-posts', channel],
    queryFn: () => request<{ posts: SocialPost[]; error: string | null }>(`/comments/posts?channel=${channel}`),
    staleTime: 60_000,
  })

export const saveCommentRule = (body: CommentRuleBody, id?: string) =>
  request<CommentRule>(id ? `/comments/rules/${id}` : '/comments/rules', {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify(body),
  })

export const deleteCommentRule = (id: string) => request<{ ok: true }>(`/comments/rules/${id}`, { method: 'DELETE' })

export const paymentSettingsQuery = queryOptions({
  queryKey: ['payment-settings'],
  queryFn: () => request<PaymentSettings>('/payments/settings'),
})

export const couriersQuery = queryOptions({
  queryKey: ['couriers'],
  queryFn: () => request<CourierSetting[]>('/couriers'),
})

export const saveCourier = (
  courier: string,
  body: { enabled: boolean; testMode: boolean; credentials?: Record<string, string> },
) => request<{ ok: true }>(`/couriers/${courier}`, { method: 'PUT', body: JSON.stringify(body) })

export const deleteCourier = (courier: string) => request<{ ok: true }>(`/couriers/${courier}`, { method: 'DELETE' })

export const savePaymentProvider = (
  provider: string,
  body: { enabled: boolean; testMode: boolean; credentials?: Record<string, string> },
) => request<{ ok: true }>(`/payments/settings/${provider}`, { method: 'PUT', body: JSON.stringify(body) })

export const removePaymentProvider = (provider: string) =>
  request<{ ok: true }>(`/payments/settings/${provider}`, { method: 'DELETE' })

export const createPaymentMethod = (body: PaymentMethodInput) =>
  request<{ id: string }>('/payments/methods', { method: 'POST', body: JSON.stringify(body) })

export const updatePaymentMethod = (id: string, body: PaymentMethodInput) =>
  request<{ ok: true }>(`/payments/methods/${id}`, { method: 'PUT', body: JSON.stringify(body) })

export const deletePaymentMethod = (id: string) =>
  request<{ ok: true }>(`/payments/methods/${id}`, { method: 'DELETE' })

export const sendPaymentLink = (orderId: string) =>
  request<{ url: string | null; sent: boolean }>(`/orders/${orderId}/payment-link`, { method: 'POST' })

export const playbooksQuery = queryOptions({
  queryKey: ['playbooks'],
  queryFn: () => request<Playbook[]>('/playbooks'),
})

/** Teammates' changes waiting on a skill. */
export const skillChangesQuery = (playbookId: string) =>
  queryOptions({
    queryKey: ['playbooks', playbookId, 'changes'],
    queryFn: () => request<ChangeRequest[]>(`/playbooks/${playbookId}/changes`),
  })
export const askSkillChange = (playbookId: string, body: { trigger: string; instructions: string }) =>
  request<{ id: string }>(`/playbooks/${playbookId}/changes`, { method: 'POST', body: JSON.stringify(body) })
export const decideSkillChange = (id: string, approve: boolean) =>
  request<unknown>(`/playbooks/changes/${id}/${approve ? 'approve' : 'send-back'}`, { method: 'POST' })
export const savePlaybook = (body: PlaybookBody, id?: string) =>
  request<Playbook>(id ? `/playbooks/${id}` : '/playbooks', { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) })

/** A skill as a file to share (SKILL.md and its tests), saved by the browser. */
export const skillFileLink = (id: string) => `/api/playbooks/${id}/file`
/** A skill file read for the owner to check before adding it. */
export const readSkillFile = (file: File) => {
  const body = new FormData()
  body.append('file', file)
  return request<SkillFileRead>('/playbooks/file/read', { method: 'POST', body })
}
/** The lines of a skill from a file worth a look, including what the AI sees as risky. */
export const skillFileFlags = (skill: SkillFile) =>
  request<{ flags: SkillFileFlag[] }>('/playbooks/file/flags', { method: 'POST', body: JSON.stringify(skill) })
/** A customer agent as a file to share (its words, skills and tests), saved by the browser. */
export const agentFileLink = (id: string) => `/api/agents/${id}/file`
/** An agent file read for the owner to check before adding it. */
export const readAgentFile = (file: File) => {
  const body = new FormData()
  body.append('file', file)
  return request<AgentFileRead>('/agents/file/read', { method: 'POST', body })
}
/** The lines of an agent from a file worth a look, including what the AI sees as risky. */
export const agentFileFlags = (agent: AgentFile) =>
  request<{ flags: SkillFileFlag[] }>('/agents/file/flags', { method: 'POST', body: JSON.stringify(agent) })
/** Adds the checked agent as a draft. */
export const importAgent = (body: ImportAgentBody) =>
  request<{ id: string }>('/agents/file', { method: 'POST', body: JSON.stringify(body) })
/** Copies a skill or customer agent to another shop the person runs: off, or a draft, there until its tests pass. */
export const copyToShop = (kind: 'skill' | 'agent', id: string, shopId: string) =>
  request<CopiedToShop>(`/${kind === 'skill' ? 'playbooks' : 'agents'}/${id}/copy`, {
    method: 'POST',
    body: JSON.stringify({ shopId }),
  })
/** Adds the checked skill, off until its tests pass. */
export const importSkill = (body: ImportSkillBody) =>
  request<Playbook>('/playbooks/file', { method: 'POST', body: JSON.stringify(body) })

export const suggestSkillChecks = (skill: SuggestChecksBody) =>
  request<{ checks: SkillCheck[] }>('/playbooks/suggest-checks', { method: 'POST', body: JSON.stringify(skill) })

export const deletePlaybook = (id: string) => request<{ ok: true }>(`/playbooks/${id}`, { method: 'DELETE' })

/** An item's saved versions (routine, skill, rules…), newest first. */
export const revisionsQuery = (kind: RevisionKind, itemId: string) =>
  queryOptions({
    queryKey: ['revisions', kind, itemId],
    queryFn: () => request<Revision[]>(`/revisions/${kind}/${encodeURIComponent(itemId)}`),
  })

/** Everything changed in the shop, newest first (Settings → Changes); `actor` keeps the AI's or people's. */
export const shopChangesQuery = (actor?: 'ai' | 'owner') =>
  infiniteQueryOptions({
    queryKey: ['revisions', 'feed', actor ?? 'all'],
    queryFn: ({ pageParam }) => {
      const q = new URLSearchParams({ ...(actor ? { actor } : {}), ...(pageParam ? { before: pageParam } : {}) })
      return request<ShopChange[]>(`/revisions?${q}`)
    },
    initialPageParam: '',
    getNextPageParam: (last) => (last.length >= 50 ? last.at(-1)?.at : undefined),
  })

/** Takes back one setting change (its fields only), from the Changes page. */
export const undoSettingChange = (revisionId: string) =>
  request<{ ok: true }>(`/revisions/${revisionId}/undo`, { method: 'POST' })

/** Brings a saved version back; it becomes the newest, so it can be undone the same way. */
export const restoreRevision = (id: string) =>
  request<{ ok: true; version: number; replaced: number; recreated: boolean }>(`/revisions/${id}/restore`, {
    method: 'POST',
  })

export const playbookVersionsQuery = (id: string) =>
  queryOptions({
    queryKey: ['playbooks', id, 'versions'],
    queryFn: () => request<PlaybookVersion[]>(`/playbooks/${id}/versions`),
  })

/** The shop's test chats after a skill edit, with the version to go back to. */
/** A skill's new words run against the shop's tests, before they're saved. */
export const checkSkill = (body: SkillCheckBody) =>
  request<TestChatRunSummary>('/playbooks/check', { method: 'POST', body: JSON.stringify(body) })

/** A rule drafted from a teammate's correction, or null when it's a fact. Saves nothing. */
export const draftRule = (body: RuleDraftBody) =>
  request<{ draft: RuleDraft | null }>('/playbooks/rule-draft', { method: 'POST', body: JSON.stringify(body) })

export const restorePlaybook = (id: string, versionId: string) =>
  request<Playbook>(`/playbooks/${id}/restore/${versionId}`, { method: 'POST' })

export const aiToolsQuery = queryOptions({
  queryKey: ['ai-tools'],
  queryFn: () => request<AiTool[]>('/ai-tools'),
})

export const aiToolCallsQuery = (id: string) =>
  queryOptions({
    queryKey: ['ai-tools', id, 'calls'],
    queryFn: () => request<AiToolCall[]>(`/ai-tools/${id}/calls`),
  })

/** Ready-made connections, the shop's country first. */
export const actionTemplatesQuery = queryOptions({
  queryKey: ['ai-tools', 'templates'],
  queryFn: () => request<(ActionTemplate & { fits: boolean; added: boolean })[]>('/ai-tools/templates'),
})

export const addActionTemplate = (key: string, body: { secret: string; addSkill: boolean }) =>
  request<AiTool[]>(`/ai-tools/templates/${key}`, { method: 'POST', body: JSON.stringify(body) })

export const saveAiTool = (body: AiToolBody, id?: string) =>
  request<AiTool>(id ? `/ai-tools/${id}` : '/ai-tools', { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) })

export const deleteAiTool = (id: string) => request<{ ok: true }>(`/ai-tools/${id}`, { method: 'DELETE' })

export const testAiTool = (
  body: AiToolBody & {
    id?: string
    input: Record<string, string | number | boolean>
    customer?: Record<string, string>
  },
) => request<AiToolTestResult>('/ai-tools/test', { method: 'POST', body: JSON.stringify(body) })

/**
 * The AI's draft for a teammate to edit: the next reply, or what the team asked for (`remind`: what they owe;
 * `receipt`: thanks for a payment just recorded, with what's left).
 */
export const suggestReplyFor = (conversationId: string, ask?: 'remind' | 'receipt') =>
  request<{ text: string }>(`/conversations/${conversationId}/suggest${ask ? `?ask=${ask}` : ''}`, { method: 'POST' })

export const summarizeConversation = (conversationId: string) =>
  request<{ summary: string }>(`/conversations/${conversationId}/summary`, { method: 'POST' })

export const rewriteText = (text: string, mode: (typeof REWRITE_MODE_IDS)[number], conversationId?: string) =>
  request<{ text: string }>('/ai/rewrite', { method: 'POST', body: JSON.stringify({ text, mode, conversationId }) })

export const saveAiVoice = (body: AiVoiceBody) =>
  request<AiSettings>('/ai/voice', { method: 'PUT', body: JSON.stringify(body) })

export const testAiVoice = (body: AiVoiceBody) =>
  request<{ ok: true } | { ok: false; error: string }>('/ai/voice/test', { method: 'POST', body: JSON.stringify(body) })

/** Back to separate keys: each job as it was before one key took over. */
export const restoreAiEach = (body: AiEachBody) =>
  request<AiSettings>('/ai/each', { method: 'POST', body: JSON.stringify(body) })

/** Forgets a key kept for a provider no model uses any more. */
export const forgetAiKey = (provider: string) =>
  request<AiSettings>(`/ai/keys/${encodeURIComponent(provider)}`, { method: 'DELETE' })

export const saveAiPhotos = (body: AiPhotoBody) =>
  request<AiSettings>('/ai/photos', { method: 'PUT', body: JSON.stringify(body) })

export const testAiPhotos = (body: AiPhotoBody) =>
  request<{ ok: true } | { ok: false; error: string }>('/ai/photos/test', {
    method: 'POST',
    body: JSON.stringify(body),
  })

export const testAiDecisions = (body: AiDecisionsBody) =>
  request<{ ok: true } | { ok: false; error: string }>('/ai/decisions/test', {
    method: 'POST',
    body: JSON.stringify(body),
  })

export const saveAiDecisions = (body: AiDecisionsBody) =>
  request<AiSettings>('/ai/decisions', { method: 'PUT', body: JSON.stringify(body) })

export const saveAiChecks = (body: AiChecksBody) =>
  request<AiSettings>('/ai/checks', { method: 'PUT', body: JSON.stringify(body) })

export const testAiChecks = (body: AiChecksBody) =>
  request<{ ok: true } | { ok: false; error: string }>('/ai/checks/test', {
    method: 'POST',
    body: JSON.stringify(body),
  })

export const saveAiEmbedding = (body: AiEmbeddingBody) =>
  request<AiSettings>('/ai/embedding', { method: 'PUT', body: JSON.stringify(body) })

export const testAiEmbedding = (body: AiEmbeddingBody) =>
  request<{ ok: true; dimensions: number } | { ok: false; error: string }>('/ai/embedding/test', {
    method: 'POST',
    body: JSON.stringify(body),
  })

export const explainQuery = (messageId: string) =>
  queryOptions({
    queryKey: ['explain', messageId],
    queryFn: () => request<AiRunExplanation>(`/messages/${messageId}/explain`),
    staleTime: Number.POSITIVE_INFINITY,
  })

// --- Shops and team ------------------------------------------------------------------------------

export const shopsQuery = queryOptions({
  queryKey: ['shops'],
  queryFn: () => request<{ shops: ShopSummary[]; current: string | null }>('/shops'),
  staleTime: 60_000,
})

export const createShop = (body: CreateShopBody) =>
  request<ShopSummary>('/shops', { method: 'POST', body: JSON.stringify(body) })

export const teamQuery = queryOptions({
  queryKey: ['team'],
  queryFn: () => request<ShopTeammate[]>('/team'),
})

export const addTeammate = (body: AddTeammateBody) =>
  request<{ id: string; created: boolean; invited: boolean }>('/team', { method: 'POST', body: JSON.stringify(body) })

export const setTeammateRole = (userId: string, role: ShopSummary['role']) =>
  request<{ role: string }>(`/team/${userId}`, { method: 'PATCH', body: JSON.stringify({ role }) })

export const removeTeammate = (userId: string) => request<{ ok: true }>(`/team/${userId}`, { method: 'DELETE' })

export const resetTeammatePassword = (userId: string, password: string) =>
  request<{ ok: true }>(`/team/${userId}/password`, { method: 'POST', body: JSON.stringify({ password }) })

export const connectMeta = (body: ConnectMetaBody) =>
  request<InboxItem>('/inboxes/meta', { method: 'POST', body: JSON.stringify(body) })

/** The shop's Meta app: the webhook address key and verify token to paste into Meta, and whether its secret is saved. */
export const metaAppQuery = queryOptions({
  queryKey: ['inboxes', 'meta-app'],
  queryFn: () => request<MetaAppPublic>('/inboxes/meta-app'),
})

// --- Routines ------------------------------------------------------------------------------------

export const goalsQuery = (
  filter: { status?: 'active' | 'ended' | 'all'; conversationId?: string; routine?: string | 'none' } = {},
) =>
  queryOptions({
    queryKey: ['goals', filter],
    queryFn: () => request<GoalItem[]>(`/goals${toQuery(filter)}`),
    refetchInterval: LIVE_INTERVAL_MS,
  })

export const goalQuery = (id: string) =>
  queryOptions({ queryKey: ['goals', 'one', id], queryFn: () => request<GoalItem>(`/goals/${id}`) })

/** A follow-up routine's totals, or "none" for goals started in a chat. */
export const goalStatsQuery = (routine: string | 'none') =>
  queryOptions({
    queryKey: ['goals', 'stats', routine],
    queryFn: () =>
      request<{ active: number; done: number; failed: number; paid: number; soldOrders: number; sold: number }>(
        `/goals/stats${toQuery({ routine })}`,
      ),
  })

export const createGoal = (body: CreateGoalBody) =>
  request<{ id: string }>('/goals', { method: 'POST', body: JSON.stringify(body) })

export const stopGoal = (id: string) => request<{ ok: true }>(`/goals/${id}/stop`, { method: 'POST' })

export const explainGoalEventQuery = (eventId: string) =>
  queryOptions({
    queryKey: ['explain', 'goal-event', eventId],
    queryFn: () => request<AiRunExplanation>(`/goals/events/${eventId}/explain`),
    staleTime: Number.POSITIVE_INFINITY,
  })

// --- Telegram ------------------------------------------------------------------------------------

export const telegramQuery = queryOptions({
  queryKey: ['telegram'],
  queryFn: () => request<TelegramStatus>('/telegram'),
})

export const connectTelegram = (token: string) =>
  request<{ username: string }>('/telegram/bot', { method: 'PUT', body: JSON.stringify({ token }) })

export const disconnectTelegram = () => request<{ ok: true }>('/telegram/bot', { method: 'DELETE' })

export const linkTelegram = () =>
  request<{ code: string; url: string; minutes: number }>('/telegram/link', { method: 'POST' })

export const unlinkTelegram = (userId?: string) =>
  request<{ ok: true }>(userId ? `/telegram/links/${userId}` : '/telegram/link', { method: 'DELETE' })

export const testTelegram = () => request<{ ok: true }>('/telegram/test', { method: 'POST' })

// --- Questions the AI asked the team -------------------------------------------------------------

export const questionsQuery = (conversationId: string) =>
  queryOptions({
    queryKey: ['questions', conversationId],
    queryFn: () => request<OwnerQuestion[]>(`/questions?conversationId=${conversationId}`),
    refetchInterval: LIVE_INTERVAL_MS,
  })

export const answerQuestion = (id: string, answer: string) =>
  request<{ ok: true }>(`/questions/${id}/answer`, { method: 'POST', body: JSON.stringify({ answer }) })

export const dismissQuestion = (id: string) => request<{ ok: true }>(`/questions/${id}/dismiss`, { method: 'POST' })

/** Sends the AI's draft for a question to the customer as it is. */
export const sendQuestionDraft = (id: string) =>
  request<{ ok: true }>(`/questions/${id}/send-draft`, { method: 'POST' })

// --- Routines ------------------------------------------------------------------------------------

export const routinesQuery = queryOptions({
  queryKey: ['routines'],
  queryFn: () => request<RoutineItem[]>('/routines'),
  refetchInterval: LIVE_INTERVAL_MS,
})

/** "Describe it": a job drafted from the owner's words, to fill in the New routine form. */
export const draftJob = (text: string) =>
  request<JobDraftItem>('/routines/draft', { method: 'POST', body: JSON.stringify({ text }) })
export const routineTemplatesQuery = queryOptions({
  queryKey: ['routines', 'templates'],
  queryFn: () => request<(RoutineTemplate & { added: boolean })[]>('/routines/templates'),
})

const RUNS_PAGE = 10
/** A job's runs, newest first, a page at a time (paged on the server). */
export const routineRunsQuery = (routineId: string) =>
  infiniteQueryOptions({
    queryKey: ['routines', routineId, 'runs'],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      request<RoutineRunItem[]>(
        `/routines/${routineId}/runs?${new URLSearchParams({ limit: String(RUNS_PAGE), ...(pageParam ? { before: pageParam } : {}) })}`,
      ),
    getNextPageParam: (last) => (last.length === RUNS_PAGE ? last.at(-1)?.startedAt : undefined),
  })

/** Why a routine may be doing nothing: setup it needs, what it waits for, runs it skipped lately. */
export const routineHealthQuery = (routineId: string) =>
  queryOptions({
    queryKey: ['routines', routineId, 'health'],
    queryFn: () => request<RoutineHealth>(`/routines/${routineId}/health`),
  })

export const markRoutineRunSeen = (runId: string) => request<void>(`/routines/runs/${runId}/seen`, { method: 'POST' })

export const createRoutine = (body: RoutineBody | { templateKey: string }) =>
  request<RoutineItem>('/routines', { method: 'POST', body: JSON.stringify(body) })

export const updateRoutine = (id: string, body: Partial<RoutineBody>) =>
  request<RoutineItem>(`/routines/${id}`, { method: 'PATCH', body: JSON.stringify(body) })

export const deleteRoutine = (id: string) => request<{ ok: true }>(`/routines/${id}`, { method: 'DELETE' })

export const runRoutineNow = (id: string) => request<RoutineRunItem>(`/routines/${id}/run`, { method: 'POST' })

/** One run with its job's id, for the run page; checks again every few seconds while it's running. */
export const routineRunQuery = (runId: string) =>
  queryOptions({
    queryKey: ['routines', 'run', runId],
    queryFn: () => request<{ routineId: string; run: RoutineRunItem }>(`/routines/runs/${runId}`),
    refetchInterval: (q) => (q.state.data?.run.status === 'running' ? 3000 : false),
  })
export const stopRoutineRun = (runId: string) => request<void>(`/routines/runs/${runId}/stop`, { method: 'POST' })
/** "For next time": a note added to the job's runbook. */
export const addRunbookNote = (routineId: string, text: string) =>
  request<RoutineItem>(`/routines/${routineId}/notes`, { method: 'POST', body: JSON.stringify({ text }) })
export const explainRoutineRunQuery = (runId: string) =>
  queryOptions({
    queryKey: ['explain', 'routine-run', runId],
    queryFn: () => request<AiRunExplanation>(`/routines/runs/${runId}/explain`),
    staleTime: Number.POSITIVE_INFINITY,
  })

// --- Learning ------------------------------------------------------------------------------------

export const learningsQuery = (status: 'proposed' | 'decided' = 'proposed') =>
  queryOptions({ queryKey: ['learning', status], queryFn: () => request<Learning[]>(`/learning?status=${status}`) })

export const learnedSkillsQuery = queryOptions({
  queryKey: ['learning', 'skills'],
  queryFn: () => request<LearnedSkill[]>('/learning/skills'),
})

export const learningRoundQuery = queryOptions({
  queryKey: ['learning', 'round'],
  queryFn: () => request<{ status: string; summary: string; createdAt: string } | null>('/learning/rounds'),
})

export const runLearning = () => request<{ suggested: number }>('/learning/run', { method: 'POST' })

export const approveLearning = (id: string, body: ApproveLearningBody) =>
  request<{ ok: true }>(`/learning/${id}/approve`, { method: 'POST', body: JSON.stringify(body) })

export const rejectLearning = (id: string) => request<{ ok: true }>(`/learning/${id}/reject`, { method: 'POST' })

export const testChatsQuery = queryOptions({
  queryKey: ['learning', 'tests'],
  queryFn: () => request<TestChat[]>('/learning/tests'),
})

export const createTestChat = (body: CreateTestChatBody) =>
  request<{ id: string }>('/learning/tests', { method: 'POST', body: JSON.stringify(body) })

/** Saves a chat that never reached a customer (Try it, a practice chat) as a test. */
export const createTestFromTurns = (turns: TestChatTurn[]) =>
  request<{ id: string }>('/learning/tests/from-chat', { method: 'POST', body: JSON.stringify({ turns }) })

export const updateTestChat = (id: string, body: { name?: string; expect?: string }) =>
  request<{ ok: true }>(`/learning/tests/${id}`, { method: 'PATCH', body: JSON.stringify(body) })

export const deleteTestChat = (id: string) => request<{ ok: true }>(`/learning/tests/${id}`, { method: 'DELETE' })

export const runTestChats = () => request<TestChatRunSummary>('/learning/tests/run', { method: 'POST' })
/** One customer agent's tests (the builder's Tests tab), and running them now. */
export const agentTestsQuery = (agent: string) =>
  queryOptions({
    queryKey: ['learning', 'tests', agent],
    queryFn: () => request<TestChat[]>(`/learning/tests?agent=${encodeURIComponent(agent)}`),
  })
export const runAgentTests = (agent: string) =>
  request<TestChatRunSummary>(`/learning/tests/run?agent=${encodeURIComponent(agent)}`, { method: 'POST' })
/** Some tests now (Test page): one agent's (`sales` for the Sales agent's own), one kind of them, or one test. */
export const runTests = (only: { agent?: string; source?: TestSource; test?: string }) =>
  request<TestChatRunSummary>(`/learning/tests/run${toQuery(only)}`, { method: 'POST' })
/** The hard-case pack added to one agent's tests (`sales` for the Sales agent). */
export const addHardCases = (agent: string) =>
  request<{ added: number }>(`/learning/tests/hard-cases${toQuery({ agent })}`, { method: 'POST' })
/** An agent's tests with new steps in place ("Check first"); nothing is saved. */
export const checkAgentSteps = (agent: string, body: { steps: string[]; handOver: string[] }) =>
  request<TestChatRunSummary>(`/agents/${encodeURIComponent(agent)}/check`, {
    method: 'POST',
    body: JSON.stringify(body),
  })

/** Artifacts: the shop's own, and the Library's ready ones not added yet. */
export const artifactsQuery = queryOptions({
  queryKey: ['artifacts'],
  queryFn: () =>
    request<{ artifacts: ArtifactItem[]; templates: { key: string; name: string; opensOn: string }[] }>('/artifacts'),
})
export const artifactQuery = (id: string) =>
  queryOptions({ queryKey: ['artifacts', id], queryFn: () => request<ArtifactItem>(`/artifacts/${id}`) })
/** Recent orders with a chat, to try an artifact on. */
export const artifactOrdersQuery = (id: string) =>
  queryOptions({
    queryKey: ['artifacts', id, 'orders'],
    queryFn: () => request<{ number: number; status: string; customer: string | null }[]>(`/artifacts/${id}/orders`),
  })
export const createArtifact = (body: { template: string } | { playbookId: string } | { words: string }) =>
  request<ArtifactItem>('/artifacts', { method: 'POST', body: JSON.stringify(body) })
export const saveArtifactDraft = (id: string, definition: ArtifactDefinition) =>
  request<ArtifactItem>(`/artifacts/${id}/draft`, { method: 'PUT', body: JSON.stringify({ definition }) })
export const redraftArtifact = (id: string, body: { change?: string; answer?: string }) =>
  request<ArtifactItem>(`/artifacts/${id}/redraft`, { method: 'POST', body: JSON.stringify(body) })
export const approveArtifact = (id: string) => request<ArtifactItem>(`/artifacts/${id}/approve`, { method: 'POST' })
export const setArtifactOn = (id: string, on: boolean) =>
  request<ArtifactItem>(`/artifacts/${id}/enabled`, { method: 'POST', body: JSON.stringify({ on }) })
export const deleteArtifact = (id: string) => request<void>(`/artifacts/${id}`, { method: 'DELETE' })
/** Tries it as a customer would, on a real order: nothing is booked. */
export const tryArtifact = (id: string, body: { orderNumber?: number; productIds?: string[] }) =>
  request<ArtifactCard>(`/artifacts/${id}/try`, { method: 'POST', body: JSON.stringify(body) })
/** A teammate sends an artifact's card into a chat. */
export const sendArtifact = (
  id: string,
  body: { conversationId: string; orderNumber?: number; productIds?: string[] },
) => request<ArtifactCard>(`/artifacts/${id}/send`, { method: 'POST', body: JSON.stringify(body) })
export const answerArtifactTry = (runId: string, answer: string) =>
  request<ArtifactCard>(`/artifacts/runs/${runId}/answer`, { method: 'POST', body: JSON.stringify({ answer }) })

/** An agent's running trial of new words on some chats, the ones before it, and its chats a day. */
export const agentTrialsQuery = (agent: string) =>
  queryOptions({
    queryKey: ['agents', agent, 'trials'],
    queryFn: () => request<AgentTrials>(`/agents/${encodeURIComponent(agent)}/trials`),
    refetchInterval: LIVE_INTERVAL_MS,
  })
const trialPath = (agent: string, trial?: string) =>
  `/agents/${encodeURIComponent(agent)}/trials${trial ? `/${encodeURIComponent(trial)}` : ''}`
export const startAgentTrial = (agent: string, body: StartTrialBody) =>
  request<AgentTrials>(trialPath(agent), { method: 'POST', body: JSON.stringify(body) })
export const raiseTrialShare = (agent: string, trial: string, share: TrialShare) =>
  request<AgentTrials>(`${trialPath(agent, trial)}/share`, { method: 'POST', body: JSON.stringify({ share }) })
export const stopAgentTrial = (agent: string, trial: string) =>
  request<AgentTrials>(`${trialPath(agent, trial)}/stop`, { method: 'POST' })
export const applyAgentTrial = (agent: string, trial: string) =>
  request<AgentTrials>(`${trialPath(agent, trial)}/use`, { method: 'POST' })

/** Whether tests rerun after edits, and what the last run of all of them cost (null before any run). */
export const testsAfterEditsQuery = queryOptions({
  queryKey: ['learning', 'tests', 'after-edits'],
  queryFn: () => request<{ on: boolean; costUsd: number | null }>('/learning/tests/after-edits'),
})
export const setTestsAfterEdits = (on: boolean) =>
  request<{ on: boolean; costUsd: number | null }>('/learning/tests/after-edits', {
    method: 'PUT',
    body: JSON.stringify({ on }),
  })

export const runTestChatsWith = (id: string, body: ApproveLearningBody) =>
  request<TestChatRunSummary>(`/learning/${id}/run-tests`, { method: 'POST', body: JSON.stringify(body) })

export const tryLearning = (id: string, body: ApproveLearningBody) =>
  request<LearningTrial>(`/learning/${id}/try`, { method: 'POST', body: JSON.stringify(body) })

// --- AI permissions and approvals ----------------------------------------------------------------

export const permissionsQuery = queryOptions({
  queryKey: ['ai-permissions'],
  queryFn: () => request<AiPermissions>('/approvals/permissions'),
})

export const savePermissions = (body: AiPermissions) =>
  request<AiPermissions>('/approvals/permissions', { method: 'PUT', body: JSON.stringify(body) })

/** Returns in a chat, newest first. */
export const returnsQuery = (conversationId: string) =>
  queryOptions({
    queryKey: ['returns', conversationId],
    queryFn: () => request<ReturnSummary[]>(`/returns?conversationId=${conversationId}`),
    refetchInterval: LIVE_INTERVAL_MS,
  })
/** The returned items reached the shop; the agent takes it from there. */
export const markReturnReceived = (id: string) => request<{ ok: true }>(`/returns/${id}/received`, { method: 'POST' })
export const approvalsQuery = (conversationId?: string) =>
  queryOptions({
    queryKey: ['approvals', conversationId ?? 'all'],
    queryFn: () => request<ApprovalItem[]>(`/approvals${conversationId ? `?conversationId=${conversationId}` : ''}`),
    refetchInterval: LIVE_INTERVAL_MS,
  })

export const approvalQuery = (id: string) =>
  queryOptions({
    queryKey: ['approvals', 'one', id],
    queryFn: () => request<ApprovalDetail>(`/approvals/${id}`),
  })

/**
 * Approves or declines an ask. Approving can carry an edited draft and a wider yes (`allow`, owners and admins);
 * declining, a reason. `ruleId` is the wider yes saved, for Undo.
 */
export const decideApproval = (id: string, approve: boolean, text?: string, allow?: AllowChoice) =>
  request<{ ok: true; done: string; ruleId: string | null }>(`/approvals/${id}/${approve ? 'approve' : 'reject'}`, {
    method: 'POST',
    body: JSON.stringify({ ...(text ? { text } : {}), ...(allow ? { allow } : {}) }),
  })

/** Saves a wider yes picked on an assistant card (the chat approves the card itself). */
export const allowToolCall = (toolCallId: string, allow: AllowChoice) =>
  request<{ ok: true; ruleId: string }>(`/approvals/tool-call/${encodeURIComponent(toolCallId)}/allow`, {
    method: 'POST',
    body: JSON.stringify(allow),
  })
export const allowRulesQuery = queryOptions({
  queryKey: ['allow-rules'],
  queryFn: () => request<AllowRule[]>('/approvals/rules'),
})
export const removeAllowRule = (id: string) => request<{ ok: true }>(`/approvals/rules/${id}`, { method: 'DELETE' })
export const setPermission = (key: AlwaysAllowKey, mode: PermissionMode) =>
  request<AiPermissions>('/approvals/permissions/one', { method: 'PUT', body: JSON.stringify({ key, mode }) })

// --- Outside AI agents (MCP) ---------------------------------------------------------------------

export const agentTokensQuery = queryOptions({
  queryKey: ['agent-tokens'],
  queryFn: () => request<ApiTokenItem[]>('/agent-tokens'),
})

export const createAgentToken = (body: { name: string; scope: 'read' | 'write' }) =>
  request<{ token: string }>('/agent-tokens', { method: 'POST', body: JSON.stringify(body) })

export const agentInfoQuery = queryOptions({
  queryKey: ['agent-tokens', 'info'],
  queryFn: () => request<{ url: string; public: boolean }>('/agent-tokens/info'),
  staleTime: Number.POSITIVE_INFINITY,
})

export const connectedAppsQuery = queryOptions({
  queryKey: ['agent-tokens', 'apps'],
  queryFn: () => request<ConnectedAppItem[]>('/agent-tokens/apps'),
})

export const disconnectApp = (id: string) => request<{ ok: true }>(`/agent-tokens/apps/${id}`, { method: 'DELETE' })

export const revokeAgentToken = (id: string) => request<{ ok: true }>(`/agent-tokens/${id}`, { method: 'DELETE' })

/** "Your website" at setup: reads the shop's site and keeps its useful pages as the AI's knowledge. */
export const readShopSite = (url: string) =>
  request<ShopSiteRead>('/onboarding/site', { method: 'POST', body: JSON.stringify({ url }) })
export const onboardingQuery = queryOptions({
  queryKey: ['onboarding'],
  queryFn: () => request<OnboardingStatus>('/onboarding'),
})

export const completeOnboarding = () => request<OnboardingStatus>('/onboarding/complete', { method: 'POST' })
/** Settings → System: each part of the install, working or not. Owners and admins only. */
export const systemQuery = queryOptions({
  queryKey: ['system'],
  queryFn: () => request<{ checks: SystemCheck[]; checkedAt: string }>('/system'),
  staleTime: 5 * 60_000,
})

export const runPractice = (persona: PracticePersonaId) =>
  request<PracticeResult>('/ai/practice', { method: 'POST', body: JSON.stringify({ persona }) })

export const setFirstPassword = (password: string) =>
  request<{ ok: true }>('/me/password', { method: 'POST', body: JSON.stringify({ password }) })

export const passTeamStep = () => request<OnboardingStatus>('/onboarding/team', { method: 'POST' })
export const passTailorStep = () => request<OnboardingStatus>('/onboarding/tailor', { method: 'POST' })
/** The setup agent's suggestions from the owner's three answers; nothing is saved. */
export const proposeSetup = (body: SetupAnswers) =>
  request<SetupProposal>('/agents/setup/propose', { method: 'POST', body: JSON.stringify(body) })
/** Adds the suggestions the owner kept. */
export const applySetup = (body: z.input<typeof applySetupBody>) =>
  request<{ ok: true }>('/agents/setup/apply', { method: 'POST', body: JSON.stringify(body) })

export const aiQuickSetup = (body: AiQuickSetupBody) =>
  request<{ ok: true; settings: AiSettings; warning?: string } | { ok: false; error: string }>('/ai/quick-setup', {
    method: 'POST',
    body: JSON.stringify(body),
  })

export const priceIdeasQuery = queryOptions({
  queryKey: ['products', 'price-ideas'],
  queryFn: () => request<PriceSuggestion[]>('/products/price-ideas'),
})
export const answerPriceIdea = (id: string, answer: 'apply' | 'dismiss') =>
  request<{ changeId?: string }>(`/products/price-ideas/${id}/${answer}`, { method: 'POST' })
export const saveStocktake = (body: StocktakeBody) =>
  request<{ changed: number; skipped: number; changeId?: string }>('/products/stocktake', {
    method: 'POST',
    body: JSON.stringify(body),
  })
export const importProducts = (body: ImportProductsBody) =>
  request<{ products: number; photos: number; photosSkipped: number }>('/products/import', {
    method: 'POST',
    body: JSON.stringify(body),
  })

/** The Agents page: each agent's status, last 7 days and cost this month. */
/** Starts a draft agent for the Agent Architect to build. */
/** Discovery: the AI's product searches, newest first, with what each showed and the order that followed. */
export const discoverySearchesQuery = queryOptions({
  queryKey: ['discovery', 'searches'],
  queryFn: () => request<DiscoveryPage>('/discovery/searches'),
})
export const discoveryStatsQuery = queryOptions({
  queryKey: ['discovery', 'stats'],
  queryFn: () => request<DiscoveryStats>('/discovery/stats'),
})
export const discoveryMissesQuery = queryOptions({
  queryKey: ['discovery', 'not-found'],
  queryFn: () => request<DiscoveryMiss[]>('/discovery/not-found'),
})
/** The shop's picking rules: plain lines the AI follows after a customer's must-haves. */
export const pickingRulesQuery = queryOptions({
  queryKey: ['discovery', 'rules'],
  queryFn: () => request<{ rules: string[] }>('/discovery/rules'),
})
export const savePickingRules = (rules: string[]) =>
  request<{ rules: string[] }>('/discovery/rules', { method: 'PUT', body: JSON.stringify({ rules }) })

/** "Bring your rules": a pasted policy or a file read into an agent draft; nothing is saved. */
export const readRules = (body: { title: string; text: string }) =>
  request<RulesReading>('/agents/rules/read', { method: 'POST', body: JSON.stringify(body) })
export const readRulesFile = (file: File) => {
  const body = new FormData()
  body.append('file', file)
  return request<RulesReading>('/agents/rules/read-file', { method: 'POST', body })
}
/** The checked draft becomes an agent (a draft until its tests pass); its rules are kept as knowledge. */
export const createFromRules = (body: CreateFromRulesBody) =>
  request<{ id: string }>('/agents/rules', { method: 'POST', body: JSON.stringify(body) })

export const startAgentBuild = (kind: 'customer' | 'owner') =>
  request<{ id: string }>('/ai/architect', { method: 'POST', body: JSON.stringify({ kind }) })
/** The owner's chat with the Architect for one agent, to pick up where they left off. */
export const builderChatQuery = (key: string) =>
  queryOptions({
    queryKey: ['agents', key, 'builder'],
    queryFn: () => request<{ messages: UIMessage[] }>(`/ai/architect/${key}`),
    staleTime: Number.POSITIVE_INFINITY,
  })
export const agentsQuery = queryOptions({
  queryKey: ['agents'],
  queryFn: () => request<AgentSummary[]>('/agents'),
})
/** The Agents page's top strip. */
/** What the AI knows: what it reads, and what customers asked about lately. */
export const agentsKnowsQuery = queryOptions({
  queryKey: ['agents', 'knows'],
  queryFn: () => request<AgentsKnows>('/agents/knows'),
})
export const agentsOverviewQuery = queryOptions({
  queryKey: ['agents', 'overview'],
  queryFn: () => request<AgentsOverview>('/agents/overview'),
})
/** What one agent did lately. */
export const agentActivityQuery = (id: AgentId) =>
  infiniteQueryOptions({
    queryKey: ['agents', id, 'activity'],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      request<AgentActivityPage>(
        `/agents/${id}/activity?${new URLSearchParams(pageParam ? { before: pageParam } : {})}`,
      ),
    getNextPageParam: (last) => last.next ?? undefined,
  })
/** An agent's memory note (agents that work for the team): one Markdown note it keeps across chats and runs. */
export const agentMemoryQuery = (id: AgentId) =>
  queryOptions({
    queryKey: ['agents', id, 'memory'],
    queryFn: () =>
      request<{
        text: string
        tidied: { at: string; merged: number; removed: number } | null
        /** Lines it wrote after reading a customer's or an outside service's words, waiting for the owner's OK. */
        pending: { id: string; text: string; heading: string | null; at: string }[]
      }>(`/agents/${id}/memory`),
  })
/** Keeps a line waiting for the owner's OK in the agent's memory, or drops it. */
export const decideMemoryLine = (id: AgentId, lineId: string, keep: boolean) =>
  request<void>(`/agents/${id}/memory/pending/${lineId}`, { method: 'POST', body: JSON.stringify({ keep }) })
/** Puts an agent's memory back as it was before the AI last tidied it. */
export const undoMemoryTidy = (id: AgentId) => request<void>(`/agents/${id}/memory/undo-tidy`, { method: 'POST' })
export const saveAgentMemory = (id: AgentId, text: string) =>
  request<void>(`/agents/${id}/memory`, { method: 'PUT', body: JSON.stringify({ text }) })
/** The built-in instructions an agent reads (without the owner's own words). */
export const agentPromptQuery = (id: AgentId) =>
  queryOptions({
    queryKey: ['agents', id, 'prompt'],
    queryFn: () => request<{ text: string }>(`/agents/${id}/prompt`),
    staleTime: 60_000,
  })
/** A new agent that works for the team; returns its key. */
export const createAgent = (body: CreateAgentBody) =>
  request<{ id: string }>('/agents', { method: 'POST', body: JSON.stringify(body) })
export const deleteAgent = (id: AgentId) => request<void>(`/agents/${id}`, { method: 'DELETE' })
/** The owner's words, models and monthly cap for one agent. */
export const updateAgent = (id: AgentId, body: z.input<typeof updateAgentBody>) =>
  request<void>(`/agents/${id}`, { method: 'PUT', body: JSON.stringify(body) })
/** Routines paused as a whole (no scheduled or event runs). */
export const routinesStateQuery = queryOptions({
  queryKey: ['routines', 'state'],
  queryFn: () => request<RoutinesState>('/routines/state'),
})
export const setRoutinesPaused = (paused: boolean) =>
  request<RoutinesState>('/routines/state', { method: 'PUT', body: JSON.stringify({ paused }) })

export const postsQuery = queryOptions({
  queryKey: ['posts'],
  queryFn: () => request<{ posts: Post[]; accounts: PostAccount[] }>('/posts'),
})

export const checkPostAccount = (body: PostAccountBody) =>
  request<{ name: string; boards: { id: string; name: string }[] }>('/posts/accounts/check', {
    method: 'POST',
    body: JSON.stringify(body),
  })
export const connectPostAccount = (body: PostAccountBody) =>
  request<{ id: string; name: string }>('/posts/accounts', { method: 'POST', body: JSON.stringify(body) })
export const removePostAccount = (id: string) => request<{ ok: true }>(`/posts/accounts/${id}`, { method: 'DELETE' })

export const savePost = (body: PostBody, id?: string) =>
  request<Post>(id ? `/posts/${id}` : '/posts', { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) })

export const approvePost = (id: string, scheduledAt?: string | null) =>
  request<Post>(`/posts/${id}/approve`, { method: 'POST', body: JSON.stringify({ scheduledAt }) })

export const movePost = (id: string, scheduledAt: Date) =>
  request<Post>(`/posts/${id}/time`, {
    method: 'PUT',
    body: JSON.stringify({ scheduledAt: scheduledAt.toISOString() }),
  })

export const postInsightsQuery = (range: InsightsRange) =>
  queryOptions({
    queryKey: ['posts', 'insights', range],
    queryFn: () => request<PostInsights>(`/posts/insights?range=${range}`),
  })

export const postFindingsQuery = (range: InsightsRange) =>
  queryOptions({
    queryKey: ['posts', 'findings', range],
    queryFn: () => request<{ findings: { text: string; ask: string }[] }>(`/posts/insights/findings?range=${range}`),
    staleTime: 60 * 60_000,
  })

export const rewritePost = (body: { text: string; channel: PostChannel; mode: PostRewriteMode; hasPhotos: boolean }) =>
  request<{ text: string }>('/posts/rewrite', { method: 'POST', body: JSON.stringify(body) })

export const retryPost = (id: string) => request<Post>(`/posts/${id}/retry`, { method: 'POST' })

export const deletePost = (id: string) => request<{ ok: true }>(`/posts/${id}`, { method: 'DELETE' })

export type PostVersion = { angle: string; caption: string; captions: Partial<Record<PostChannel, string>> }

export const writePost = (body: {
  productIds: string[]
  channels: PostChannel[]
  idea?: string
  images: string[]
  photoNotes: Record<string, PostPhotoNote>
}) =>
  request<{ versions: PostVersion[]; photoNotes: Record<string, PostPhotoNote>; photosUnread: boolean }>(
    '/posts/write',
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
  )

// --- Bookings --------------------------------------------------------------------------------------

/** Bookings that start in a window (a week), earliest first; only one customer's when `contactId` is set. */
export const bookingsQuery = (from: Date, to: Date, contactId?: string) =>
  queryOptions({
    queryKey: ['bookings', from.toISOString(), to.toISOString(), contactId ?? null],
    queryFn: () =>
      request<BookingItem[]>(
        `/bookings?${new URLSearchParams({ from: from.toISOString(), to: to.toISOString(), ...(contactId ? { contactId } : {}) })}`,
      ),
  })
/** Products with a duration: what customers can book. */
export const bookingServicesQuery = queryOptions({
  queryKey: ['bookings', 'services'],
  queryFn: () => request<{ id: string; name: string; durationMinutes: number }[]>('/bookings/services'),
})
/** Open start times for a service over the next two weeks. */
export const bookingSlotsQuery = (productId: string) =>
  queryOptions({
    queryKey: ['bookings', 'slots', productId],
    queryFn: () => request<string[]>(`/bookings/slots?${new URLSearchParams({ productId })}`),
  })
export const createBooking = (body: CreateBookingBody) =>
  request<{ id: string }>('/bookings', { method: 'POST', body: JSON.stringify(body) })
export const updateBooking = (id: string, body: UpdateBookingBody) =>
  request<{ ok: true }>(`/bookings/${id}`, { method: 'PATCH', body: JSON.stringify(body) })

/** Products bought in the same order as this one (at least twice in a year), most first. */
export const boughtTogetherQuery = (productId: string) =>
  queryOptions({
    queryKey: ['products', productId, 'bought-together'],
    queryFn: () => request<{ productId: string; orders: number }[]>(`/products/${productId}/bought-together`),
  })

/** What customers said about a product in chat, newest first, with the average. */
export const productReviewsQuery = (productId: string) =>
  queryOptions({
    queryKey: ['products', productId, 'reviews'],
    queryFn: () =>
      request<{ items: ReviewItem[]; average: number | null; count: number }>(`/products/${productId}/reviews`),
  })

/** The AI's note on a chat's latest handover, while it's still with a person and nobody has replied. */
export const handoverNoteQuery = (conversationId: string) =>
  queryOptions({
    queryKey: ['conversation', conversationId, 'handover-note'],
    queryFn: () =>
      request<{ reason: string | null; note: HandoverNote | null } | null>(
        `/conversations/${conversationId}/handover-note`,
      ),
  })

/** The shop's own customer fields, which the AI fills in from chats. */
export const customerFieldsQuery = queryOptions({
  queryKey: ['customer-fields'],
  queryFn: () => request<CustomerFieldItem[]>('/customer-fields'),
  staleTime: 30_000,
})

export const createCustomerField = (body: CustomerFieldBody) =>
  request<CustomerFieldItem>('/customer-fields', { method: 'POST', body: JSON.stringify(body) })

export const updateCustomerField = (id: string, body: Partial<CustomerFieldBody>) =>
  request<CustomerFieldItem>(`/customer-fields/${id}`, { method: 'PATCH', body: JSON.stringify(body) })

export const deleteCustomerField = (id: string) => request<void>(`/customer-fields/${id}`, { method: 'DELETE' })

export const shopTaxQuery = queryOptions({
  queryKey: ['workspace', 'tax'],
  queryFn: () => request<{ tax: ShopTax | null }>('/workspace/tax'),
})

export const saveShopTax = (tax: ShopTax | null) =>
  request<{ tax: ShopTax | null }>('/workspace/tax', { method: 'PUT', body: JSON.stringify({ tax }) })

export const targetsQuery = queryOptions({
  queryKey: ['targets'],
  queryFn: () => request<TargetItem[]>('/targets'),
  refetchInterval: 60_000,
})

export const createTarget = (body: TargetBody) =>
  request<TargetItem>('/targets', { method: 'POST', body: JSON.stringify(body) })

export const stopTarget = (id: string) => request<TargetItem>(`/targets/${id}/stop`, { method: 'POST' })

/** The agent drafts a plan toward the target (an AI call). */
export const draftTargetPlan = (id: string) => request<TargetItem>(`/targets/${id}/plan`, { method: 'POST' })

export const chatLinksQuery = queryOptions({
  queryKey: ['chat-links'],
  queryFn: () => request<{ whatsapp: string | null; links: ChatLinkItem[] }>('/chat-links'),
})

export const createChatLink = (body: ChatLinkBody) =>
  request<{ id: string; name: string; ref: string }>('/chat-links', { method: 'POST', body: JSON.stringify(body) })

export const deleteChatLink = (id: string) => request<void>(`/chat-links/${id}`, { method: 'DELETE' })

export const discountCodesQuery = queryOptions({
  queryKey: ['discounts'],
  queryFn: () => request<DiscountCode[]>('/discounts'),
  staleTime: 30_000,
})

export const saveDiscountCode = (body: DiscountCodeBody, id?: string) =>
  request<DiscountCode>(id ? `/discounts/${id}` : '/discounts', {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify(body),
  })

export const deleteDiscountCode = (id: string) => request<void>(`/discounts/${id}`, { method: 'DELETE' })

export const referralQuery = queryOptions({
  queryKey: ['discounts', 'referral'],
  queryFn: () => request<{ offer: ReferralOffer | null }>('/discounts/referral'),
})

export const pointsCardQuery = queryOptions({
  queryKey: ['discounts', 'points'],
  queryFn: () => request<{ card: PointsCard | null }>('/discounts/points'),
})

export const savePointsCard = (card: PointsCard | null) =>
  request<{ card: PointsCard | null }>('/discounts/points', { method: 'PUT', body: JSON.stringify({ card }) })

export const saveReferral = (offer: ReferralOffer | null) =>
  request<{ offer: ReferralOffer | null }>('/discounts/referral', { method: 'PUT', body: JSON.stringify({ offer }) })

/** The private link to an order's invoice page, made the first time it's asked for. */
export const orderInvoiceUrl = (orderId: string) =>
  request<{ url: string }>(`/orders/${orderId}/invoice`, { method: 'POST' })

/** Two customers who look like one person; `proven`: their own channel proves the shared detail. */
export type DuplicatePair = {
  keep: { id: string; name: string | null; proven: boolean }
  merge: { id: string; name: string | null; proven: boolean }
  reason: 'phone' | 'email'
}

/** Customers who look like one person, the older one first (kept by default). */
export const duplicatesQuery = queryOptions({
  queryKey: ['contacts', 'duplicates'],
  queryFn: () => request<DuplicatePair[]>('/contacts/duplicates'),
})

/** `sure`: the team checked it's one person, when their own channels don't prove it. */
export const mergeContact = (id: string, into: string, sure = false) =>
  request<CustomerProfile>(`/contacts/${id}/merge`, { method: 'POST', body: JSON.stringify({ into, sure }) })

export type CustomerBalance = {
  owed: number
  currency: string | null
  orders: { id: string; number: number; due: number; payBy: string | null }[]
  /** Owed on orders past the day the customer said they'd pay by. */
  overdue: number
  history: LedgerItem[]
}

/** What a customer owes across their orders. */
export const customerBalanceQuery = (contactId: string) =>
  queryOptions({
    queryKey: ['contacts', contactId, 'balance'],
    queryFn: () => request<CustomerBalance>(`/contacts/${contactId}/balance`),
  })

/** The private link to what a customer owes (their statement page). */
export const statementLink = (contactId: string) => request<{ url: string }>(`/contacts/${contactId}/statement-link`)

/** Money a customer paid toward what they owe; it settles their oldest orders first. */
export const receiveFromCustomer = (contactId: string, amount: number) =>
  request<CustomerBalance & { settled: number[] }>(`/contacts/${contactId}/payment`, {
    method: 'POST',
    body: JSON.stringify({ amount }),
  })

/** A customer's message in English; translated once, then kept on the message. */
export const translateMessage = (messageId: string) =>
  request<{ text: string }>(`/messages/${messageId}/translate`, { method: 'POST' })

export const blockContact = (id: string, blocked: boolean) =>
  request<CustomerProfile>(`/contacts/${id}/block`, { method: 'POST', body: JSON.stringify({ blocked }) })

/** The same action on many chats from the inbox list. */
export const bulkConversations = (body: BulkConversationsBody) =>
  request<{ done: number }>('/conversations/bulk', { method: 'POST', body: JSON.stringify(body) })

/** A teammate's better answer to an AI reply: saved to the shop's knowledge. */
export const correctReply = (messageId: string, text: string) =>
  request<{ knowledgeId: string }>(`/messages/${messageId}/correction`, {
    method: 'POST',
    body: JSON.stringify({ text }),
  })

/** The Library: ready-made agents, skills and routines, with what the shop has added and still needs. */
/** What the shop assistant can do (Library agents and skills, and the owner's own), with whether each is on. */
export const abilitiesQuery = queryOptions({
  queryKey: ['abilities'],
  queryFn: () => request<Ability[]>('/abilities'),
})
/** Switches an ability on (its tests may run first, and it stays off unless they pass) or off. */
export const switchAbility = (key: string, on: boolean) =>
  request<AbilitySwitched>(`/abilities/${encodeURIComponent(key)}`, { method: 'POST', body: JSON.stringify({ on }) })

export const libraryQuery = queryOptions({
  queryKey: ['library'],
  queryFn: () => request<LibraryItem[]>('/library'),
})
/** Adds a Library entry: an agent as a draft with its tests, a skill or a routine. */
export const addFromLibrary = (key: string) =>
  request<LibraryAdded>(`/library/${encodeURIComponent(key)}`, { method: 'POST' })

/** Who the shop buys from. */
export const suppliersQuery = queryOptions({
  queryKey: ['suppliers'],
  queryFn: () => request<SupplierItem[]>('/suppliers'),
  staleTime: 30_000,
})
export const createSupplier = (body: SupplierBody) =>
  request<SupplierItem>('/suppliers', { method: 'POST', body: JSON.stringify(body) })
export const updateSupplier = (id: string, body: Partial<SupplierBody>) =>
  request<SupplierItem>(`/suppliers/${id}`, { method: 'PATCH', body: JSON.stringify(body) })
export const deleteSupplier = (id: string) => request<void>(`/suppliers/${id}`, { method: 'DELETE' })

/** Orders to suppliers, newest first. */
export const purchaseOrdersQuery = queryOptions({
  queryKey: ['purchase-orders'],
  queryFn: () => request<PurchaseOrderView[]>('/purchase-orders'),
})
/** Place, cancel or receive an order to a supplier. */
export const movePurchaseOrder = (id: string, step: 'place' | 'cancel') =>
  request<void>(`/purchase-orders/${id}/${step}`, { method: 'POST' })
/** Marks an order received: each option's count arrived, or all of it when left out. */
export const receivePurchaseOrder = (id: string, received: Record<string, number>) =>
  request<void>(`/purchase-orders/${id}/receive`, { method: 'POST', body: JSON.stringify({ received }) })

/** Who stopped or restarted broadcasts, newest first. */
export const optOutsQuery = queryOptions({
  queryKey: ['broadcasts', 'opt-outs'],
  queryFn: () => request<ConsentEntry[]>('/broadcasts/opt-outs'),
})

/** Something the shop spent outside its orders. */
export const addExpense = (body: ExpenseBody) =>
  request<{ id: string }>('/money/expenses', { method: 'POST', body: JSON.stringify(body) })
export const deleteExpense = (id: string) => request<void>(`/money/expenses/${id}`, { method: 'DELETE' })

export const salePagesQuery = queryOptions({
  queryKey: ['sale-pages'],
  queryFn: () => request<SalePageItem[]>('/sale-pages'),
})

export const deleteSalePage = (id: string) => request<void>(`/sale-pages/${id}`, { method: 'DELETE' })

export const giveawayDrawsQuery = (postId: string) =>
  queryOptions({
    queryKey: ['posts', postId, 'giveaway'],
    queryFn: () => request<GiveawayDraw[]>(`/posts/${postId}/giveaway`),
  })

export const drawGiveaway = (postId: string, mustInclude?: string) =>
  request<GiveawayDraw>(`/posts/${postId}/giveaway`, { method: 'POST', body: JSON.stringify({ mustInclude }) })

// --- Market trends ---------------------------------------------------------------------------------------------

export const marketReportsQuery = () =>
  queryOptions({ queryKey: ['trends'], queryFn: () => request<MarketReportRow[]>('/trends') })

/** One report; while it plans or researches, it's read again every two seconds (its steps move live). */
export const marketReportQuery = (id: string) =>
  queryOptions({
    queryKey: ['trends', id],
    queryFn: () => request<MarketReport>(`/trends/${id}`),
    refetchInterval: (q) => (q.state.data && ['planning', 'researching'].includes(q.state.data.status) ? 2000 : false),
  })

export const startMarketReport = (question: string) =>
  request<{ id: string }>('/trends', { method: 'POST', body: JSON.stringify({ question }) })

export const answerMarketPlan = (id: string, approved: boolean, brief?: MarketBrief) =>
  request<{ ok: true }>(`/trends/${id}/plan`, { method: 'POST', body: JSON.stringify({ approved, brief }) })

export const setMarketIdea = (id: string, ideaId: string, status: MarketIdea['status'], reason?: MarketDismissReason) =>
  request<MarketIdea[]>(`/trends/${id}/ideas/${ideaId}`, { method: 'PATCH', body: JSON.stringify({ status, reason }) })
