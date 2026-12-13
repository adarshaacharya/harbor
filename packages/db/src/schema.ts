import type {
  AdReferral,
  AdvanceRule,
  AgentIcon,
  AgentId,
  AgentTrialChanges,
  AiActivityData,
  AiActivityKind,
  AiLimitAction,
  AiLimitReplies,
  AiPermissions,
  AiProviderId,
  AiRouting,
  AiSellingStyle,
  AiThinking,
  AiTone,
  AiToolAgent,
  AiToolParam,
  AiUsageSource,
  ApprovalCard,
  ApprovalKind,
  ApprovalStatus,
  ArtifactCardStep,
  ArtifactDefinition,
  ArtifactDraftNotes,
  AskRisk,
  AskSource,
  AskUndo,
  Attachment,
  AutoAssignMode,
  BookingStatus,
  BroadcastAudience,
  BroadcastVariables,
  BusinessHours,
  BusinessProfile,
  BuyingIntent,
  BuyingRhythm,
  ChatResult,
  ChatResultCredit,
  ChatReviewIssue,
  ChatReviewSignals,
  CommentRoute,
  CourierStage,
  CustomerAttributes,
  CustomerStage,
  CustomerToolGroup,
  DiscountKind,
  EmailMeta,
  EmbeddingProviderId,
  FollowUpStop,
  GoalEventItem,
  GoalKind,
  GoalStatus,
  Learning,
  LostReason,
  MarketBrief,
  MarketClaim,
  MarketFinding,
  MarketIdea,
  MarketOwnEvidence,
  MarketReportStatus,
  MarketStep,
  MessageChecks,
  ModelPrice,
  OnboardingState,
  OrderField,
  PaymentMethodKind,
  PhotoProviderId,
  PointsCard,
  PostChannel,
  PostPhotoNote,
  PostResult,
  PostStatus,
  ProductFunnel,
  ProductMustHaves,
  QuietHours,
  ReferralOffer,
  ReportFigures,
  ReportRecipe,
  ReportRunFile,
  ReportRunSource,
  ReportRunStatus,
  ReportSendWhen,
  ReturnItem,
  ReturnState,
  ReturnWant,
  RevisionActorKind,
  RevisionKind,
  RevisionSource,
  RoutineBuiltIn,
  RoutineChannel,
  RoutineFollowUp,
  RoutineNotify,
  RoutineOutcome,
  RoutineRunItem,
  RoutineRunSource,
  RoutineRunStatus,
  RoutineToolset,
  RoutineTrigger,
  SegmentRules,
  SentTemplate,
  ShopEventData,
  ShopEventType,
  ShopPage,
  ShopTax,
  SkillCheck,
  TargetMeasure,
  TargetPlan,
  TemplateComponent,
  TestChatTurn,
  TestToolMock,
  TrialAudience,
  TrialStatus,
  UsageChannel,
  VoiceProviderId,
} from '@harbor/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { organizations, users } from './auth-schema.ts'

/**
 * pgvector without a fixed size: shops pick their own embedding model, and models differ in size. Each row
 * records the model that made it, and searches only compare rows of the shop's current model.
 */
const vector = customType<{ data: number[]; driverData: string }>({
  dataType: () => 'vector',
  toDriver: (value) => `[${value.join(',')}]`,
  fromDriver: (value) => JSON.parse(value) as number[],
})

export const channelEnum = pgEnum('channel', ['whatsapp', 'instagram', 'messenger', 'email', 'widget'])
export const conversationStatusEnum = pgEnum('conversation_status', ['open', 'pending', 'resolved'])
export const messageDirectionEnum = pgEnum('message_direction', ['inbound', 'outbound'])
export const senderTypeEnum = pgEnum('sender_type', ['contact', 'user', 'ai', 'system'])
export const messageStatusEnum = pgEnum('message_status', [
  'received',
  'pending',
  'sent',
  'delivered',
  'read',
  'failed',
])

/**
 * The shop a row belongs to. Inserts fill it from the shop the request or job runs in (see tenant.ts),
 * and row-level security only shows the current shop's rows.
 */
const shopId = () =>
  text('shop_id')
    .notNull()
    .default(sql`nullif(current_setting('app.shop_id', true), '')`)
    .references(() => organizations.id, { onDelete: 'cascade' })

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
}

/** A connected channel account: one WhatsApp number, IG account, FB page, mailbox or widget. */
export const inboxes = pgTable(
  'inboxes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    channel: channelEnum('channel').notNull(),
    name: text('name').notNull(),
    /** Channel-side account id, e.g. the WhatsApp phone_number_id. */
    externalAccountId: text('external_account_id').notNull(),
    aiEnabled: boolean('ai_enabled').notNull().default(true),
    /** With the AI on: its replies wait as drafts for a teammate to send (the channel's "Drafts" mode). */
    aiDrafts: boolean('ai_drafts').notNull().default(false),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    ...timestamps,
  },
  (t) => [uniqueIndex('inboxes_channel_account_uq').on(t.channel, t.externalAccountId)],
)

/**
 * A shop's Meta app, which its WhatsApp, Messenger and Instagram channels share. Meta signs every webhook with the
 * app's secret, so each shop has its own webhook address (`webhookKey` is in it) and the signature is checked
 * against that shop's secret.
 */
export const metaApps = pgTable(
  'meta_apps',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    /** Public and random: the last part of the shop's webhook address. */
    webhookKey: text('webhook_key').notNull(),
    /** Made by the app; the owner copies it into the Meta app's webhook settings. */
    verifyToken: text('verify_token').notNull(),
    /** Encrypted with encryptSecret(). Empty until the owner pastes it. */
    appSecretEncrypted: text('app_secret_encrypted'),
    /** Last 4 characters, so the team can tell which secret is saved. */
    secretHint: text('secret_hint'),
    ...timestamps,
  },
  (t) => [uniqueIndex('meta_apps_shop_uq').on(t.shopId), uniqueIndex('meta_apps_webhook_key_uq').on(t.webhookKey)],
)

export const contacts = pgTable(
  'contacts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    name: text('name'),
    phone: text('phone'),
    email: text('email'),
    attributes: jsonb('attributes').$type<CustomerAttributes>().notNull().default({}),
    /**
     * Values of the shop's private fields, by field id: only the team sees them. Kept apart from attributes so no AI
     * reads them, down to the owner's data questions (no grant to harbor_analyst).
     */
    privateFields: jsonb('private_fields').$type<Record<string, string>>().notNull().default({}),
    /** The customer's labels, one set for the person: tagging any of their chats tags them. */
    labels: text('labels').array().notNull().default(sql`'{}'::text[]`),
    /** Set when the customer asked to stop broadcasts (replied STOP). Chats still work. */
    optedOutAt: timestamp('opted_out_at', { withTimezone: true }),
    /** Blocked by the team (spam, scams): messages are kept, the chat stays closed and the AI never answers. */
    blockedAt: timestamp('blocked_at', { withTimezone: true }),
    /** The private link's token for what they owe (/statement/<token>); made the first time it's asked for. */
    statementToken: text('statement_token').unique(),
    ...timestamps,
  },
  (t) => [index('contacts_labels_idx').using('gin', t.labels)],
)

/** Links a channel user (wa_id, IGSID, PSID, email) to one contact, so one person = one profile. */
export const contactIdentities = pgTable(
  'contact_identities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    channel: channelEnum('channel').notNull(),
    externalId: text('external_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('contact_identities_channel_external_uq').on(t.shopId, t.channel, t.externalId),
    index('contact_identities_contact_idx').on(t.contactId),
  ],
)

export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    inboxId: uuid('inbox_id')
      .notNull()
      .references(() => inboxes.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    status: conversationStatusEnum('status').notNull().default('open'),
    assigneeUserId: text('assignee_user_id'),
    /** How close the customer is to buying, from their latest message (Decisions model). */
    buying: text('buying').$type<BuyingIntent>(),
    buyingAt: timestamp('buying_at', { withTimezone: true }),
    aiEnabled: boolean('ai_enabled').notNull().default(true),
    /** The ad the customer tapped to start (or restart) the chat, from WhatsApp's click-to-chat ads. */
    adReferral: jsonb('ad_referral').$type<AdReferral>(),
    /** The shop's chat link (a story, a flyer, a bio) whose message started or restarted this chat. */
    chatLinkId: uuid('chat_link_id').references((): AnyPgColumn => chatLinks.id, { onDelete: 'set null' }),
    /**
     * The customer agent that has the chat (agents.key); empty means the sales agent. It keeps it until the
     * customer's topic moves to another live agent (see routing.ts in @harbor/ai).
     */
    agentKey: text('agent_key'),
    /** Out of the inbox until then; the customer writing brings it back sooner. */
    snoozedUntil: timestamp('snoozed_until', { withTimezone: true }),
    /** A teammate just replied: the AI stays quiet in this chat until then, so it doesn't talk over them. */
    aiPausedUntil: timestamp('ai_paused_until', { withTimezone: true }),
    /** Old: labels moved to the customer (contacts.labels) in migration 0067. Kept, not used. */
    labels: text('labels').array().notNull().default(sql`'{}'::text[]`),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
    /** End of the 24-hour customer service window (WhatsApp, Instagram, Messenger). */
    windowExpiresAt: timestamp('window_expires_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    /** Website chat: when the visitor's page last checked for replies, and which page it was. */
    visitorSeenAt: timestamp('visitor_seen_at', { withTimezone: true }),
    visitorPage: text('visitor_page'),
    /** Last reply emailed to a website visitor who had left, so a burst of replies sends one email. */
    visitorEmailedAt: timestamp('visitor_emailed_at', { withTimezone: true }),
    /** Last out-of-hours auto-reply, so a customer gets it once per closed spell, not on every message. */
    awaySentAt: timestamp('away_sent_at', { withTimezone: true }),
    /** AI memory of the chat: a few lines kept up to date once it goes quiet, read in later chats. */
    summary: text('summary').notNull().default(''),
    /** Time of the last message the summary covers. */
    summarizedAt: timestamp('summarized_at', { withTimezone: true }),
    /** Time of the last message copied into the AI's Mastra memory thread for this chat (see chat-memory.ts). */
    memorySyncedAt: timestamp('memory_synced_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index('conversations_inbox_status_last_idx').on(t.inboxId, t.status, t.lastMessageAt.desc()),
    index('conversations_contact_idx').on(t.contactId),
    index('conversations_assignee_idx').on(t.assigneeUserId),
    index('conversations_labels_idx').using('gin', t.labels),
  ],
)

/**
 * The AI checking how one of its chats went, once the chat goes quiet: free signals from the chat, quick
 * questions with the Decisions model, and a full review only when something looks off. One row per check;
 * a chat that carries on is checked again from where the last check ended.
 */
export const chatReviews = pgTable(
  'chat_reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    /** Time of the last message this check covers. */
    coversUntil: timestamp('covers_until', { withTimezone: true }).notNull(),
    /** Something looks off: the chat shows under "Needs a look" until someone marks it done. */
    flagged: boolean('flagged').notNull().default(false),
    /** 1 (bad) to 5 (excellent), from the full review; null when the quick checks found nothing to review. */
    score: integer('score'),
    /** One line on what went wrong (or right). */
    summary: text('summary').notNull().default(''),
    issues: jsonb('issues').$type<ChatReviewIssue[]>().notNull().default([]),
    /** What raised the flag: handovers, failed sends, unanswered messages and the quick checks' chances. */
    signals: jsonb('signals').$type<ChatReviewSignals>().notNull().default({}),
    /** A teammate's answer: "done" (looked at it) or "wrong" (not a problem; the reviewer learns from it). */
    verdict: text('verdict').$type<'done' | 'wrong'>(),
    verdictBy: text('verdict_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('chat_reviews_conversation_idx').on(t.conversationId, t.createdAt.desc()),
    index('chat_reviews_open_idx').on(t.shopId, t.createdAt.desc()).where(sql`${t.flagged} and ${t.verdict} is null`),
  ],
)

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    direction: messageDirectionEnum('direction').notNull(),
    senderType: senderTypeEnum('sender_type').notNull(),
    senderUserId: text('sender_user_id'),
    /** For an AI message: the agent that wrote it (agents.key). Only the sales agent writes in customer chats today. */
    agentKey: text('agent_key'),
    content: text('content').notNull().default(''),
    /** A customer's message in English for the team, made when a teammate asks (Translate), kept so it's paid once. */
    translation: text('translation'),
    attachments: jsonb('attachments').$type<Attachment[]>().notNull().default([]),
    /** WhatsApp template this message was sent as (needed outside the 24-hour window). */
    template: jsonb('template').$type<SentTemplate>(),
    /** Email only: subject and threading headers. */
    email: jsonb('email').$type<EmailMeta>(),
    /** The Decisions model's answers on a customer message, when it ran (see triage/decide.ts). */
    checks: jsonb('checks').$type<MessageChecks>(),
    /** AI replies: the Mastra trace behind it, for the "Why?" inspector. */
    /** Choices to tap under the message (WhatsApp buttons, quick replies, chips on the website); id comes back. */
    choices: jsonb('choices').$type<{ id: string; label: string }[]>(),
    /**
     * Which of the agent's steps an AI reply followed, and its hand-over reason, matched the first time someone opens
     * "Why this answer" (one Decisions-model call per reply, then kept). `lines` are the matched words themselves
     * (the agent's steps, or lines of the skill it used when the agent has none), kept as they were then.
     */
    followed: jsonb('followed').$type<{ steps: number[]; handOver: number | null; lines?: string[] }>(),
    aiTraceId: text('ai_trace_id'),
    /** An artifact the message opened (a card the customer taps through), drawn with it wherever the chat shows. */
    artifactRunId: uuid('artifact_run_id').references((): AnyPgColumn => artifactRuns.id, { onDelete: 'set null' }),
    /** Channel-side message id (wamid...). Unique when present, for idempotent webhook handling. */
    externalId: text('external_id'),
    /**
     * How many parts of an outgoing message the channel already took (each photo, then the text), saved after each,
     * so a retried send carries on from the next part instead of sending them again.
     */
    sentParts: integer('sent_parts').notNull().default(0),
    status: messageStatusEnum('status').notNull(),
    error: text('error'),
    /** Internal note between teammates: never sent to the customer, and shown to the AI only when `forAi`. */
    isPrivate: boolean('is_private').notNull().default(false),
    /** A teammate's note the AI follows too ("VIP, free delivery OK"): part of what it knows about the customer. */
    forAi: boolean('for_ai').notNull().default(false),
    /** User ids @mentioned in a note. */
    mentions: text('mentions').array().notNull().default(sql`'{}'::text[]`),
    /** Meaning of the text for search by meaning; filled in by the worker. */
    embedding: vector('embedding'),
    /** "provider/model" that made the embedding. */
    embeddingModel: text('embedding_model'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('messages_conversation_created_idx').on(t.conversationId, t.createdAt),
    uniqueIndex('messages_external_id_uq').on(t.shopId, t.externalId).where(sql`${t.externalId} is not null`),
    // Inbox search matches words anywhere in a message.
    index('messages_content_trgm_idx').using('gin', t.content.op('gin_trgm_ops')),
  ],
)

/** How far each teammate has read each conversation; unread = customer messages after lastReadAt. */
export const conversationReads = pgTable(
  'conversation_reads',
  {
    shopId: shopId(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lastReadAt: timestamp('last_read_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.conversationId, t.userId] })],
)

/** Named, coloured tags. Customers carry label names in contacts.labels. */
export const labels = pgTable(
  'labels',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    name: text('name').notNull(),
    color: text('color').notNull().default('#8B8B8B'),
    description: text('description'),
    /** Added to chats by the Decisions model when it is sure the description fits. */
    autoApply: boolean('auto_apply').notNull().default(false),
    /** 'ai' when the AI invented the label while tagging a chat, so the team can review it. */
    createdBy: senderTypeEnum('created_by').notNull().default('user'),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [uniqueIndex('labels_name_uq').on(t.shopId, t.name)],
)

/** Saved replies teammates insert with "/shortcut". {{name}} and {{first_name}} are filled in. */
export const cannedResponses = pgTable(
  'canned_responses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    shortcut: text('shortcut').notNull(),
    content: text('content').notNull(),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [uniqueIndex('canned_responses_shortcut_uq').on(t.shopId, t.shortcut)],
)

/** Raw webhook payloads, stored before processing for idempotency, retries and replay. */
export const webhookEvents = pgTable(
  'webhook_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    source: channelEnum('source').notNull(),
    payload: jsonb('payload').notNull(),
    /**
     * The shop whose Meta app signed this webhook (WhatsApp, Messenger, Instagram). The event may only touch
     * that shop: a signature proves which Meta app sent it, not which accounts its payload names.
     */
    signedByShopId: text('signed_by_shop_id').references(() => organizations.id, { onDelete: 'cascade' }),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    error: text('error'),
  },
  (t) => [index('webhook_events_unprocessed_idx').on(t.receivedAt).where(sql`${t.processedAt} is null`)],
)

/** Catalogue item the AI can quote. Prices and stock live on variants. */
export const products = pgTable(
  'products',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    name: text('name').notNull(),
    description: text('description'),
    /** ISO 4217 code, e.g. USD, NPR, INR. */
    currency: text('currency').notNull().default('USD'),
    /** Kind of product, e.g. "Kurta" or "Saree": groups what customers buy in their insights. */
    category: text('category'),
    /** Average review rating (0–5) and how many reviews, from the shop's online store. */
    rating: doublePrecision('rating'),
    ratingCount: integer('rating_count'),
    /** Off hides the product from the AI; staff still see it. */
    active: boolean('active').notNull().default(true),
    /** Set for a service customers book a time for (a haircut, a fitting): how long it takes, in minutes. */
    durationMinutes: integer('duration_minutes'),
    /**
     * What its options are called, in order ("Colour", "Size"): each variant's label ("Red / L") is read as those
     * options, so the AI can match "any XL in red". Empty: labels are free text.
     */
    optionNames: text('option_names').array().notNull().default(sql`'{}'::text[]`),
    /** Pre-order: when out of stock it can still be ordered, ready this many days after; null means it can't. */
    preorderDays: integer('preorder_days'),
    /** Pre-order: the share of a pre-ordered line paid first (1–100%); the rest when it's ready. Null asks none. */
    preorderDeposit: integer('preorder_deposit'),
    /** What to ask before booking it ("Event date?"): the AI can't book until each is answered. */
    bookingQuestions: text('booking_questions').array().notNull().default(sql`'{}'::text[]`),
    /** Uploaded photo paths, the first is the cover. The AI can send them in chat. */
    images: text('images').array().notNull().default(sql`'{}'::text[]`),
    /** Set when the product comes from the shop's catalogue source (a sheet, later a store): edit it there. */
    sourceId: uuid('source_id').references((): AnyPgColumn => catalogSources.id, { onDelete: 'set null' }),
    /** The product's key in that source (for a sheet, its name in lower case). */
    /** The product's page on the store's website (synced stores), where customers can buy it. */
    pageUrl: text('page_url'),
    externalId: text('external_id'),
    /** What the last sync saw, so unchanged rows are skipped and photos are only fetched when their links change. */
    syncState: jsonb('sync_state').$type<{ hash: string; imageUrls: string[]; removed?: boolean }>(),
    /** Who the shop buys it from, for restocking. */
    supplierId: uuid('supplier_id').references((): AnyPgColumn => suppliers.id, { onDelete: 'set null' }),
    /**
     * What its first photo shows (colour, pattern, cut), described once by the photo model so a customer's photo can
     * find it by meaning (Manifest's image input), and which photo that was, to describe it again when it changes.
     */
    looks: text('looks'),
    looksOf: text('looks_of'),
    /**
     * What the product is, as name → value ("Fabric": "Cotton"): written by the team or filled in by the AI from the
     * description and photo, then checked by the team. Read by search and the AI.
     */
    details: jsonb('details').$type<Record<string, string>>().notNull().default({}),
    /** Products the owner says go well with it (a belt with jeans, gift wrap with anything): the AI suggests them. */
    pairsWith: uuid('pairs_with').array().notNull().default(sql`'{}'::uuid[]`),
    /** Meaning of its name, kind, description and options, for search by meaning; filled in by the worker. */
    embedding: vector('embedding'),
    /** "provider/model" that made the embedding. */
    embeddingModel: text('embedding_model'),
    /** The text it was made from, so only a changed product is embedded again. */
    embeddedText: text('embedded_text'),
    ...timestamps,
  },
  (t) => [
    // Trigram index for fuzzy name search ("kurta", "kurtha", "Kurta set").
    index('products_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    uniqueIndex('products_source_external_idx').on(t.sourceId, t.externalId),
  ],
)

/** A sellable option of a product, e.g. "Red / XL". Every product has at least one. */
export const productVariants = pgTable(
  'product_variants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    label: text('label').notNull().default('Default'),
    sku: text('sku'),
    price: numeric('price', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    /** What the shop paid for it. Never shown to customers or the customer AI; sets the bargaining floor. */
    costPrice: numeric('cost_price', { precision: 12, scale: 2, mode: 'number' }),
    /** The price before a sale ("was"), shown struck through; null when it isn't on sale. Above `price` when set. */
    compareAtPrice: numeric('compare_at_price', { precision: 12, scale: 2, mode: 'number' }),
    stock: integer('stock').notNull().default(0),
    /** The variant's key in the product's catalogue source (its SKU, or its label in lower case). */
    externalId: text('external_id'),
    /** Which of the product's photos shows this option ("the red one"); sent first when a customer asks for it. */
    image: text('image'),
    ...timestamps,
  },
  (t) => [index('product_variants_product_idx').on(t.productId)],
)

export const orderStatusEnum = pgEnum('order_status', ['pending', 'confirmed', 'fulfilled', 'cancelled'])
export const paymentStatusEnum = pgEnum('payment_status', ['unpaid', 'partial', 'paid'])
export const orderEventKindEnum = pgEnum('order_event_kind', [
  'placed',
  'updated',
  'confirmed',
  'fulfilled',
  'cancelled',
  'paid',
  'delivered',
  'returned',
  'customer_confirmed',
  'attempt_failed',
  'out_for_delivery',
  'late',
  'pay_by',
])

/**
 * A customer order. The AI creates pending orders; confirming (which takes stock off the variants) or cancelling is
 * a teammate's, or the Sales agent's when the shop's "Confirming and cancelling orders" permission allows. Contact details are copied from the chat at order time.
 */
export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    /** Human-friendly order number shown to customers, e.g. #1001. */
    number: integer('number').notNull(),
    // Orders are business records: a contact with orders cannot be deleted by accident.
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'restrict' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'set null' }),
    status: orderStatusEnum('status').notNull().default('pending'),
    currency: text('currency').notNull(),
    /** Items only. total = subtotal - discount + deliveryFee. */
    subtotal: numeric('subtotal', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
    deliveryFee: numeric('delivery_fee', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
    /** Which of the shop's delivery rules the AI used for the fee ("Outside the valley"); empty when nobody chose one yet. */
    deliveryFeeRule: text('delivery_fee_rule'),
    /** Taken off the items by the shop's discount code (discountCode), worked out in code; never more than the subtotal. */
    discount: numeric('discount', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
    discountCode: text('discount_code'),
    /** The shop's tax (shopTax) on items after discount: included in the prices, or added to the total. */
    tax: numeric('tax', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
    taxIncluded: boolean('tax_included').notNull().default(false),
    /** The chat link the order's chat came from, kept when the order is placed. */
    chatLinkId: uuid('chat_link_id').references((): AnyPgColumn => chatLinks.id, { onDelete: 'set null' }),
    /** The private link's token for the order's invoice page (/invoice/<token>); made the first time it's asked for. */
    invoiceToken: text('invoice_token').unique(),
    total: numeric('total', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    customerName: text('customer_name'),
    phone: text('phone'),
    address: text('address'),
    city: text('city'),
    paymentMethod: text('payment_method'),
    /** Pays when it arrives (cash on delivery): set by whoever places the order from the customer's words; empty when not known. */
    paysOnDelivery: boolean('pays_on_delivery'),
    paymentStatus: paymentStatusEnum('payment_status').notNull().default('unpaid'),
    /** Paid so far (an advance, then the rest); paid once it reaches the total. */
    amountPaid: numeric('amount_paid', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    /**
     * Asks the shop's cash-on-delivery advance even under the advance's minimum total: the AI set it when one of the
     * shop's skills said to (a past parcel came back, say). The amount still comes from the shop's advance setting.
     */
    askAdvance: boolean('ask_advance').notNull().default(false),
    /** Paid first for its pre-ordered items, from each product's deposit when it was placed or changed; null: none. */
    deposit: numeric('deposit', { precision: 12, scale: 2, mode: 'number' }),
    notes: text('notes'),
    /** The team's own short tags ("gift wrap", "fragile"), as typed; the AI adds them when the shop's rules say. */
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    /** Delivery details the AI marked as guessed or unclear when it placed the order; the team checks them. */
    unsureFields: text('unsure_fields').array().$type<OrderField[]>().notNull().default(sql`'{}'::text[]`),
    createdBy: senderTypeEnum('created_by').notNull(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    confirmedByUserId: text('confirmed_by_user_id'),
    /** When the customer confirmed the delivery details in chat (address, phone, that they still want it). */
    customerConfirmedAt: timestamp('customer_confirmed_at', { withTimezone: true }),
    fulfilledAt: timestamp('fulfilled_at', { withTimezone: true }),
    /** When the customer got it (they said so, or the courier did). Returns count their days from here. */
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    /** Sold on credit: the day the customer said they'd pay by. Past it and unpaid, it's overdue. */
    payBy: date('pay_by', { mode: 'string' }),
    /** When it came back undelivered, and why in the courier's or teammate's words (refused, not reachable). */
    returnedAt: timestamp('returned_at', { withTimezone: true }),
    returnReason: text('return_reason'),
    /** Who delivers it, in the shop's words (any courier, any country). */
    courier: text('courier'),
    trackingNumber: text('tracking_number'),
    /** The courier's tracking page for this parcel, for the customer to open. */
    /** The order's id in the shop's store (WooCommerce), once a confirmed chat order was sent there. */
    externalOrderId: text('external_order_id'),
    trackingUrl: text('tracking_url'),
    /** The courier plug that booked it (packages/couriers), so tracking knows whom to ask; null for typed-in ones. */
    courierPlug: text('courier_plug'),
    /** The courier's last status in its own words ("In Transit"), what it means, and when it was last asked. */
    courierStatus: text('courier_status'),
    courierStage: text('courier_stage').$type<CourierStage>(),
    courierCheckedAt: timestamp('courier_checked_at', { withTimezone: true }),
    /** The courier's own shipping label (a PDF link), for couriers that make one with the booking (Shiprocket). */
    courierLabelUrl: text('courier_label_url'),
    /**
     * When a courier booking started. Set before the courier is called, so a second booking of the same order is
     * refused; cleared when the courier plainly refused. Still set on an order that isn't sent means the booking
     * didn't finish and the courier may have the parcel: the team checks its portal.
     */
    courierBookingAt: timestamp('courier_booking_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('orders_number_uq').on(t.shopId, t.number),
    index('orders_status_created_idx').on(t.shopId, t.status, t.createdAt.desc()),
    index('orders_contact_idx').on(t.contactId),
    index('orders_tags_idx').using('gin', t.tags),
    // At most one order awaiting approval per conversation; the AI updates it instead of adding more.
    uniqueIndex('orders_one_pending_per_conversation_uq')
      .on(t.conversationId)
      .where(sql`${t.status} = 'pending' and ${t.conversationId} is not null`),
  ],
)

/** One line of an order. Product name, label and price are snapshots, so later catalogue edits do not change it. */
export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id').references(() => productVariants.id, { onDelete: 'set null' }),
    productName: text('product_name').notNull(),
    variantLabel: text('variant_label').notNull(),
    unitPrice: numeric('unit_price', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    quantity: integer('quantity').notNull(),
    /** Ordered beyond stock as a pre-order: confirming doesn't take it off stock, cancelling doesn't put it back. */
    preorder: boolean('preorder').notNull().default(false),
    /**
     * What one cost the shop when it was sold (the variant's cost price then), for profit. Null when no cost was set.
     * Owner-only, like the cost price: never shown to customers or the customer AI.
     */
    unitCost: numeric('unit_cost', { precision: 12, scale: 2, mode: 'number' }),
  },
  (t) => [index('order_items_order_idx').on(t.orderId)],
)

/**
 * A customer in a chat trying to open an order that isn't theirs by the chat (order number + the phone on it).
 * Matched rows open that order for the chat; failed ones count toward the limits in order-access.ts.
 */
/**
 * One-time codes that prove a customer owns a phone (sent by WhatsApp) or an email: once one is typed back in the
 * chat, the orders on that phone or email open to it. The worker makes each code and keeps only its hash.
 */
/** Suggested fixes the team waved off in the Inspector ("handover:<reason>", "wrong:<skill id>"), so they stay gone. */
/** "Was this helpful?" answers from customers, once a chat the AI handled went quiet (Reports › AI results). */
export const chatRatings = pgTable(
  'chat_ratings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    helpful: boolean('helpful').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('chat_ratings_created_idx').on(t.shopId, t.createdAt)],
)

/**
 * Website chat visitors, one row a visitor a day (anonymous: the id the widget keeps in their browser), for
 * Reports › AI results: visitors who chatted against those who didn't. Only while the website chat counts visits.
 */
export const siteVisits = pgTable(
  'site_visits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    visitorId: text('visitor_id').notNull(),
    day: date('day').notNull(),
    pages: integer('pages').notNull().default(1),
    /** Their cart had something in it (Shopify stores). */
    cart: boolean('cart').notNull().default(false),
  },
  (t) => [uniqueIndex('site_visits_visitor_day_uq').on(t.shopId, t.visitorId, t.day)],
)

/** Purchases on the shop's own site by a website chat visitor: from Shopify (cart attribute), WooCommerce or the site. */
export const sitePurchases = pgTable(
  'site_purchases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    visitorId: text('visitor_id').notNull(),
    source: text('source').$type<'shopify' | 'woocommerce' | 'site'>().notNull(),
    /** The store's order id or number. */
    orderRef: text('order_ref').notNull(),
    total: numeric('total', { precision: 12, scale: 2, mode: 'number' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('site_purchases_order_uq').on(t.shopId, t.source, t.orderRef),
    index('site_purchases_created_idx').on(t.shopId, t.createdAt),
  ],
)

/**
 * A teammate's change to a skill, waiting for an owner or admin (Manifest's governance: build, then approve): the
 * words they want, approved into a new version or sent back. Owners and admins change skills directly.
 */
export const changeRequests = pgTable(
  'change_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    playbookId: uuid('playbook_id')
      .notNull()
      .references(() => playbooks.id, { onDelete: 'cascade' }),
    /** The words as they were when asked, and the words wanted. */
    before: jsonb('before').$type<{ trigger: string; instructions: string }>().notNull(),
    after: jsonb('after').$type<{ trigger: string; instructions: string }>().notNull(),
    status: text('status').$type<'waiting' | 'approved' | 'sent_back'>().notNull().default('waiting'),
    requestedByUserId: text('requested_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    decidedByUserId: text('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('change_requests_playbook_idx').on(t.playbookId, t.status)],
)

export const dismissedFixes = pgTable(
  'dismissed_fixes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    key: text('key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('dismissed_fixes_key_uq').on(t.shopId, t.key)],
)

export const chatCodes = pgTable(
  'chat_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    via: text('via').$type<'whatsapp' | 'email'>().notNull(),
    /** The phone (standard form) or email (lower case) the code goes to. */
    target: text('target').notNull(),
    /** HMAC of the code; null until the worker has made it. */
    codeHash: text('code_hash'),
    tries: integer('tries').notNull().default(0),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    /** Why it didn't go out, in plain words. */
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('chat_codes_conversation_idx').on(t.conversationId, t.createdAt),
    index('chat_codes_target_idx').on(t.shopId, t.target, t.createdAt),
  ],
)

export const orderChecks = pgTable(
  'order_checks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    /** The number the customer gave, kept even when no such order exists. */
    orderNumber: integer('order_number').notNull(),
    orderId: uuid('order_id').references(() => orders.id, { onDelete: 'cascade' }),
    matched: boolean('matched').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('order_checks_conversation_idx').on(t.conversationId),
    index('order_checks_number_created_idx').on(t.shopId, t.orderNumber, t.createdAt),
  ],
)

/**
 * Prices the AI offered in a chat while bargaining, one row per offer. The floor is worked out in code (never by
 * the model), and an order placed in the same chat takes the latest offer still open.
 */
/**
 * The shop's own discount codes, for shops without an online store to hold them. The owner makes them; the AI only
 * checks and applies one a customer names. What it takes off is worked out in code (discounts.ts).
 */
export const discountCodes = pgTable(
  'discount_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    /** Upper case, as customers type it in any case. */
    code: text('code').notNull(),
    kind: text('kind').$type<DiscountKind>().notNull(),
    /** A percent (1 to 100) or an amount in the shop's currency. */
    value: numeric('value', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    /** Items total it needs; 0 for none. */
    minOrder: numeric('min_order', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
    /** Orders it can be used on in all; null for no limit. */
    maxUses: integer('max_uses'),
    /** Orders one customer can use it on. */
    perCustomer: integer('per_customer').notNull().default(1),
    /** Only this customer can use it (a thank-you or win-back code); null for anyone. */
    contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'cascade' }),
    /** A refer-a-friend code: the customer who shares it. Friends use it on a first order; never its owner. */
    referrerId: uuid('referrer_id').references(() => contacts.id, { onDelete: 'cascade' }),
    /** A bundle: the code works only when the order has every one of these products. */
    products: uuid('products').array().notNull().default(sql`'{}'::uuid[]`),
    /** Made from a customer's points: how many it used. */
    points: integer('points'),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    enabled: boolean('enabled').notNull().default(true),
    /** What it's for, in the owner's words; the AI reads it. */
    note: text('note').notNull().default(''),
    ...timestamps,
  },
  (t) => [uniqueIndex('discount_codes_shop_code_uq').on(t.shopId, t.code)],
)

/**
 * A link that opens a WhatsApp chat with a message ready (for a story, a flyer, a bio), so the shop sees which
 * brought chats and sales. Its `ref` rides in the message and tags the chat it starts.
 */
export const chatLinks = pgTable(
  'chat_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    name: text('name').notNull(),
    /** Five letters and digits, upper case, unique in the shop. */
    ref: text('ref').notNull(),
    message: text('message').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('chat_links_ref_uq').on(t.shopId, t.ref)],
)

/**
 * A number the shop wants to reach by a date ("Rs 3,00,000 in Dashain sales"). Progress is counted from orders in
 * code (targets.ts), never by the AI; the agent plans toward it and the owner approves each step.
 */
export const targets = pgTable('targets', {
  id: uuid('id').primaryKey().defaultRandom(),
  shopId: shopId(),
  name: text('name').notNull(),
  measure: text('measure').$type<TargetMeasure>().notNull(),
  goal: numeric('goal', { precision: 14, scale: 2, mode: 'number' }).notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull().defaultNow(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  /** Stopped by the owner; a target past its end is simply over. */
  stoppedAt: timestamp('stopped_at', { withTimezone: true }),
  /** The agent's plan toward it: parts with their share and steps. Drafts only; nothing goes out from here. */
  plan: jsonb('plan').$type<TargetPlan>(),
  /** When the owners were last told it's behind, so they hear it at most once a day. */
  behindAlertAt: timestamp('behind_alert_at', { withTimezone: true }),
  ...timestamps,
})

/**
 * Every change to a size's stock, written by a database trigger on product_variants (so nothing that changes stock
 * can skip it): by how much, what it came to, and why (`harbor.stock_reason` set by the change, else "changed").
 */
export const stockMoves = pgTable(
  'stock_moves',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }),
    change: integer('change').notNull(),
    stockAfter: integer('stock_after').notNull(),
    reason: text('reason').notNull(),
    /** What it was for, when the change said: an order number, a supplier order. */
    ref: text('ref'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('stock_moves_variant_idx').on(t.variantId, t.createdAt.desc())],
)

export const priceOffers = pgTable(
  'price_offers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }),
    /** The catalogue price when offered, and the price offered for one. */
    listPrice: numeric('list_price', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    price: numeric('price', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    /** 1, 2, 3…: the AI's approved offers for this item in this chat; 0 = a price the shop refused as too low. */
    round: integer('round').notNull(),
    /** What the customer asked for, when they named a price. */
    asked: numeric('asked', { precision: 12, scale: 2, mode: 'number' }),
    /** It reached the shop's lowest price. */
    final: boolean('final').notNull().default(false),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('price_offers_conversation_idx').on(t.conversationId, t.variantId)],
)

export type Inbox = typeof inboxes.$inferSelect
export type Contact = typeof contacts.$inferSelect
export type Conversation = typeof conversations.$inferSelect
export type Message = typeof messages.$inferSelect
export type Product = typeof products.$inferSelect
export type ProductVariant = typeof productVariants.$inferSelect
export type Label = typeof labels.$inferSelect
export type CannedResponse = typeof cannedResponses.$inferSelect
export type Order = typeof orders.$inferSelect
export type OrderItem = typeof orderItems.$inferSelect

// Better Auth tables (generated by `auth generate`, see apps/server/src/auth.ts).
export * from './auth-schema.ts'

/** What happened to an order and who did it, shown as its history. */
export const orderEvents = pgTable(
  'order_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    kind: orderEventKindEnum('kind').notNull(),
    actorType: senderTypeEnum('actor_type').notNull(),
    actorUserId: text('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** Short summary, e.g. "2 items · NPR 11,100" or a cancel reason. */
    detail: text('detail'),
    /** The customer's own words when they confirmed in chat. */
    quote: text('quote'),
    /** What the shop said just before `quote`, which the customer was answering: usually the order recap. */
    asked: text('asked'),
    /** Money received, in the order's currency: set on 'paid' events, so a day's takings add up. */
    amount: numeric('amount', { precision: 12, scale: 2, mode: 'number' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('order_events_order_idx').on(t.orderId, t.createdAt)],
)

type Count = { name: string; count: number }

/**
 * Each customer's buying, worked out from their orders and chats by the worker (insights.ts), so lists can
 * filter and sort by stage, spend or due date. One row per contact that has orders or messages.
 */
export const customerInsights = pgTable(
  'customer_insights',
  {
    contactId: uuid('contact_id')
      .primaryKey()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    shopId: shopId(),
    stage: text('stage').$type<CustomerStage>().notNull(),
    vip: boolean('vip').notNull().default(false),
    spendPercentile: real('spend_percentile'),
    orders: integer('orders').notNull().default(0),
    cancelled: integer('cancelled').notNull().default(0),
    totalSpent: numeric('total_spent', { precision: 14, scale: 2, mode: 'number' }).notNull().default(0),
    averageOrder: numeric('average_order', { precision: 14, scale: 2, mode: 'number' }).notNull().default(0),
    currency: text('currency').notNull().default('USD'),
    firstOrderAt: timestamp('first_order_at', { withTimezone: true }),
    lastOrderAt: timestamp('last_order_at', { withTimezone: true }),
    orderDates: timestamp('order_dates', { withTimezone: true }).array().notNull().default(sql`'{}'`),
    rhythm: text('rhythm').$type<BuyingRhythm>().notNull().default('none'),
    gapDays: real('gap_days'),
    nextDueAt: timestamp('next_due_at', { withTimezone: true }),
    topProducts: jsonb('top_products').$type<Count[]>().notNull().default([]),
    topOptions: jsonb('top_options').$type<Count[]>().notNull().default([]),
    topCategories: jsonb('top_categories').$type<Count[]>().notNull().default([]),
    codShare: real('cod_share'),
    busyMonths: integer('busy_months').array().notNull().default(sql`'{}'`),
    messages: integer('messages').notNull().default(0),
    computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('customer_insights_stage_idx').on(t.shopId, t.stage),
    index('customer_insights_due_idx').on(t.nextDueAt),
  ],
)

/** Shop-wide settings, one row per shop. */
export const workspaceSettings = pgTable('workspace_settings', {
  shopId: shopId().primaryKey(),
  name: text('name').notNull().default('My shop'),
  /** The shop's own colour for the app's accent (#rrggbb); empty keeps ink. */
  brandColor: text('brand_color'),
  /** ISO 4217 code new products start with. */
  currency: text('currency').notNull().default('USD'),
  /** ISO 3166 country code; picks which local payment apps Settings → Payments offers. */
  country: text('country'),
  /** Suggested delivery charge when confirming an order. */
  deliveryFee: numeric('delivery_fee', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
  timezone: text('timezone').notNull().default('UTC'),
  businessHours: jsonb('business_hours')
    .$type<BusinessHours>()
    .notNull()
    .default({
      enabled: false,
      days: {
        mon: { open: true, from: '10:00', to: '18:00' },
        tue: { open: true, from: '10:00', to: '18:00' },
        wed: { open: true, from: '10:00', to: '18:00' },
        thu: { open: true, from: '10:00', to: '18:00' },
        fri: { open: true, from: '10:00', to: '18:00' },
        sat: { open: false, from: '10:00', to: '18:00' },
        sun: { open: false, from: '10:00', to: '18:00' },
      },
    }),
  awayMessage: text('away_message')
    .notNull()
    .default("Thanks for your message! We're closed right now and will reply when we open."),
  autoAssign: text('auto_assign').$type<AutoAssignMode>().notNull().default('needed'),
  /** Thresholds for customer stages and VIP. Null: DEFAULT_SEGMENT_RULES. */
  segmentRules: jsonb('segment_rules').$type<SegmentRules>(),
  maxOpenChats: integer('max_open_chats').notNull().default(0),
  /**
   * Messages the shop starts (broadcasts, follow-ups not about an order or booking) per customer per 7 days; 0 = no
   * limit. Replies never count.
   */
  sendingCap: integer('sending_cap').notNull().default(3),
  /** No follow-up messages between these local times. */
  quietHours: jsonb('quiet_hours').$type<QuietHours>().notNull().default({ from: '21:00', to: '08:00' }),
  /** Refer a friend: what a friend gets off a first order, and the thank-you the owner approves; null is off. */
  referral: jsonb('referral').$type<ReferralOffer>(),
  /** Points: one per amount spent, each worth an amount off later; null is off. */
  points: jsonb('points').$type<PointsCard>(),
  /** Ask "Was this helpful?" once a chat the AI handled alone goes quiet. */
  askRating: boolean('ask_rating').notNull().default(true),
  /** Sales tax on orders and invoices; null for none. */
  tax: jsonb('tax').$type<ShopTax>(),
  /** The next order number; each shop counts from #1001. */
  nextOrderNumber: integer('next_order_number').notNull().default(1001),
  /** First-run setup: when the test chat got a reply and when the owner finished. */
  onboarding: jsonb('onboarding').$type<OnboardingState>().notNull().default({}),
  /** The public shop page (/s/<shop>): on or off, intro, featured and hidden products. */
  shopPage: jsonb('shop_page').$type<Partial<ShopPage>>().notNull().default({}),
  ...timestamps,
})

/** Whether a teammate takes auto-assigned chats, and when they last got one (for round robin). */
export const agentStatus = pgTable(
  'agent_status',
  {
    shopId: shopId(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status').$type<'online' | 'away'>().notNull().default('online'),
    lastAssignedAt: timestamp('last_assigned_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.shopId, t.userId] })],
)

/**
 * The shop's agents, one row each: who they are and what the owner set for them. Sales and the operations agent are
 * made on first read; their safety rules stay in code, this only adds the owner's own words and choices.
 */
export const agents = pgTable(
  'agents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    /** sales, assistant, or a slug for one the owner made. */
    key: text('key').notNull(),
    name: text('name').notNull(),
    /** Its line icon (AGENT_ICONS), so agents are told apart by what they do. */
    icon: text('icon').$type<AgentIcon>().notNull().default('bot'),
    /** The Library entry it was added from, so the Library knows it is in the shop. */
    templateKey: text('template_key'),
    /** The file it was added from (another shop's agent); null when made here. */
    importedFrom: text('imported_from'),
    /** The shop's own rules it was made from ("Bring your rules"), kept as a knowledge entry. */
    madeFromId: uuid('made_from_id').references((): AnyPgColumn => knowledgeSources.id, { onDelete: 'set null' }),
    /** One line on what it does, shown under its name. */
    job: text('job').notNull().default(''),
    /** customer: talks to customers, only safe tools. owner: works for the shop's team. */
    kind: text('kind').$type<'customer' | 'owner'>().notNull(),
    /** Made by the app (sales, the operations agent), not by the owner: can't be renamed or removed. */
    builtIn: boolean('built_in').notNull().default(false),
    /** The steps it follows, in order, in the owner's words: one line each, added to its built-in prompt. */
    steps: text('steps').array().notNull().default(sql`'{}'::text[]`),
    /** Customer agents: when it hands the chat to the team, in the owner's words. */
    handOver: text('hand_over').array().notNull().default(sql`'{}'::text[]`),
    /**
     * Customer agents: when it steps in, in the owner's words ("Where an order is, delivery and tracking"). The
     * Decisions model routes a chat to the live agent whose words fit the customer's message.
     */
    topics: text('topics').notNull().default(''),
    /**
     * Customer agents: what it must never say or do, in the owner's words ("Promise when a refund lands"). The reply
     * guard checks every reply against them before it is sent; instructions alone can leak.
     */
    neverRules: text('never_rules').array().notNull().default(sql`'{}'::text[]`),
    /** A draft agent takes no chats but its testers'; a live one takes everyone's. */
    status: text('status').$type<'draft' | 'live'>().notNull().default('live'),
    /** Customers (contacts.id) a draft customer agent answers, so the owner can try it on real chats first. */
    testers: uuid('testers').array().notNull().default(sql`'{}'::uuid[]`),
    /** Customer agents: the groups of tools it may use (CUSTOMER_TOOL_GROUPS); the sales agent has them all. */
    toolGroups: text('tool_groups').array().$type<CustomerToolGroup[]>().notNull().default(sql`'{}'::text[]`),
    /** Models from the shop's provider; empty uses the shop's model. The cheap one runs routines. */
    model: text('model'),
    cheapModel: text('cheap_model'),
    /** USD a month for this agent's AI calls; empty means only the shop's limit applies. */
    monthlyLimit: doublePrecision('monthly_limit'),
    /** The owner's chat with the Agent Architect that built it (AI SDK UI messages), to pick up where they left off. */
    builderChat: jsonb('builder_chat').$type<unknown[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('agents_shop_key_uq').on(t.shopId, t.key)],
)

/**
 * An agent's changed words tried on some real chats before they're used for all (Intercom Fin's gradual rollout).
 * Each chat keeps the version it got first (agent_trial_chats), so both sides are the same days' chats.
 */
export const agentTrials = pgTable(
  'agent_trials',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    /** The agent tried (agents.key). */
    agentKey: text('agent_key').notNull(),
    /** Only the changed fields, in place of the saved ones while it runs. */
    changes: jsonb('changes').$type<AgentTrialChanges>().notNull(),
    /** The saved steps and hand-over it was made from, to show what changed. */
    before: jsonb('before').$type<{ steps: string[]; handOver: string[] }>().notNull(),
    /** A share of chats, or the customers the owner picked. */
    audience: jsonb('audience').$type<TrialAudience>().notNull(),
    status: text('status').$type<TrialStatus>().notNull().default('running'),
    /** Why it stopped by itself, in plain words. */
    stopReason: text('stop_reason'),
    startedBy: text('started_by').references(() => users.id, { onDelete: 'set null' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => [
    index('agent_trials_agent_idx').on(t.shopId, t.agentKey, t.startedAt.desc()),
    uniqueIndex('agent_trials_running_uq').on(t.shopId, t.agentKey).where(sql`${t.status} = 'running'`),
  ],
)

/** Which version each chat got during a trial: decided at its first AI reply, then kept. */
export const agentTrialChats = pgTable(
  'agent_trial_chats',
  {
    trialId: uuid('trial_id')
      .notNull()
      .references(() => agentTrials.id, { onDelete: 'cascade' }),
    shopId: shopId(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    /** true: the new version answers this chat; false: the current one. */
    tried: boolean('tried').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.trialId, t.conversationId] })],
)

/**
 * What came of a stretch of chat the AI handled (see CHAT_RESULTS in @harbor/shared): one row per stretch, written
 * when the chat goes quiet, then settled by the frequent checks from the chat's orders and returns. A stretch runs
 * from the first message after the last one's end to the chat going quiet, and only counts if the AI replied in it.
 */
export const chatResults = pgTable(
  'chat_results',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    /** The customer agent that had the chat; empty means the sales agent. */
    agentKey: text('agent_key'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }).notNull(),
    /** The customer was shopping: interested or ready to buy, searched products, or asked a price. */
    shopping: boolean('shopping').notNull().default(false),
    result: text('result').$type<ChatResult>().notNull().default('open'),
    /** For a sale: how strong the link is (the AI placed it, they bought what it showed, or ordered after). */
    credit: text('credit').$type<ChatResultCredit>(),
    /** A teammate replied in the stretch: kept, so reports can split AI-alone sales from shared ones. */
    teamHelped: boolean('team_helped').notNull().default(false),
    orderIds: uuid('order_ids').array().notNull().default(sql`'{}'::uuid[]`),
    /** Order totals, in the shop's currency. */
    sales: numeric('sales', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
    /** What came back of those orders: accepted returns, or the whole order sent back. */
    returned: numeric('returned', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
    /** For a lost one: why they didn't buy, and one line of what happened. */
    lostReason: text('lost_reason').$type<LostReason>(),
    lostNote: text('lost_note'),
    /** A trial running on this agent then, and whether this chat had the new version. */
    trialId: uuid('trial_id').references(() => agentTrials.id, { onDelete: 'set null' }),
    tried: boolean('tried'),
    /** When it stopped being open. */
    settledAt: timestamp('settled_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('chat_results_stretch_uq').on(t.conversationId, t.endedAt),
    index('chat_results_ended_idx').on(t.shopId, t.endedAt.desc()),
    index('chat_results_trial_idx').on(t.trialId).where(sql`${t.trialId} is not null`),
  ],
)

/** How the AI assistant talks, what it knows about the shop and which model it runs on. One row per shop. */
/** The job columns of ai_settings kept while one key runs every job (see eachSetup). */
export type AiEachSetup = {
  provider: AiProviderId | null
  model: string | null
  baseUrl: string | null
  apiKeyEncrypted: string | null
  apiKeyHint: string | null
  photoProvider: PhotoProviderId | null
  photoModel: string | null
  photoKeyEncrypted: string | null
  photoKeyHint: string | null
  embeddingProvider: EmbeddingProviderId | null
  embeddingModel: string | null
  embeddingBaseUrl: string | null
  embeddingKeyEncrypted: string | null
  embeddingKeyHint: string | null
  voiceProvider: VoiceProviderId | null
  voiceModel: string | null
  voiceKeyEncrypted: string | null
  voiceKeyHint: string | null
  decisionsModel: string | null
}

export const aiSettings = pgTable('ai_settings', {
  shopId: shopId().primaryKey(),
  /** Master switch: off means no AI replies on any channel (the sales agent paused). */
  enabled: boolean('enabled').notNull().default(true),
  /** All routines paused: no scheduled or event runs; a manual run still works. */
  autopilotPaused: boolean('autopilot_paused').notNull().default(false),
  assistantName: text('assistant_name').notNull().default(''),
  tone: text('tone').$type<AiTone>().notNull().default('friendly'),
  /** How hard the sales agent sells; balanced by default. */
  sellingStyle: text('selling_style').$type<AiSellingStyle>().notNull().default('balanced'),
  /** The AI's first message in each chat says it is an AI (EU AI Act, Article 50). */
  saysItsAi: boolean('says_its_ai').notNull().default(true),
  language: text('language').notNull().default('auto'),
  avoid: text('avoid').notNull().default(''),
  business: jsonb('business').$type<BusinessProfile>().notNull().default({}),
  /** Null until a model is chosen; the AI doesn't answer without one. */
  provider: text('provider').$type<AiProviderId>(),
  model: text('model'),
  baseUrl: text('base_url'),
  /** Encrypted with ENCRYPTION_KEY (see secrets.ts). */
  apiKeyEncrypted: text('api_key_encrypted'),
  apiKeyHint: text('api_key_hint'),
  /** Speech-to-text for voice notes: null = off. */
  voiceProvider: text('voice_provider').$type<VoiceProviderId>(),
  voiceModel: text('voice_model'),
  voiceKeyEncrypted: text('voice_key_encrypted'),
  voiceKeyHint: text('voice_key_hint'),
  /** Embedding model for search by meaning. Null: OpenAI's text-embedding-3-small when OPENAI_API_KEY is set. */
  embeddingProvider: text('embedding_provider').$type<EmbeddingProviderId>(),
  embeddingModel: text('embedding_model'),
  embeddingBaseUrl: text('embedding_base_url'),
  embeddingKeyEncrypted: text('embedding_key_encrypted'),
  embeddingKeyHint: text('embedding_key_hint'),
  /** Vision model that describes customers' photos (product, payment screenshot, damage). */
  photoProvider: text('photo_provider').$type<PhotoProviderId>(),
  photoModel: text('photo_model'),
  photoKeyEncrypted: text('photo_key_encrypted'),
  photoKeyHint: text('photo_key_hint'),
  /** TypeSafe key for the quick checks (Jev) run on each customer message; optional. */
  checksKeyEncrypted: text('checks_key_encrypted'),
  checksKeyHint: text('checks_key_hint'),
  /**
   * Every key pasted for a job, by provider (encrypted like the rest), so switching back to a provider needs no
   * new paste and jobs on that provider keep working. Not a custom server's key, which belongs to its address.
   */
  savedKeys: jsonb('saved_keys').$type<Record<string, { encrypted: string; hint: string }>>().notNull().default({}),
  /** A model on the writing provider's key that runs decisions instead of Jev; null means Jev when its key is saved, else the writing model. */
  decisionsModel: text('decisions_model'),
  /** Ready-made routines already added to this shop, so each is added once (deleted ones stay deleted). */
  installedTemplates: text('installed_templates').array().notNull().default(sql`'{}'::text[]`),
  /** Test chats rerun on their own after the owner edits prices, products, skills or knowledge. Off: it costs AI. */
  testsAfterEdits: boolean('tests_after_edits').notNull().default(false),
  /** When they last ran after edits, and what the last run of all tests cost (shown before turning it on). */
  testsAfterEditsAt: timestamp('tests_after_edits_at', { withTimezone: true }),
  testsRunCostUsd: doublePrecision('tests_run_cost_usd'),
  /** What the AI may do alone, with approval, or never (see DEFAULT_PERMISSIONS). Null: the defaults. */
  permissions: jsonb('permissions').$type<AiPermissions>(),
  /** Monthly AI spend limit in US dollars; null = no limit. */
  /** USD of AI per chat in 24 hours; past it the chat goes to a person. Null: no per-chat cap. */
  chatDailyLimit: doublePrecision('chat_daily_limit').default(1),
  /**
   * USD one owner task may spend: an assistant reply, a background job, a specialist's task or a routine run. Checked
   * before each model call, so a task stuck in a loop stops. Null: no cap.
   */
  taskLimit: doublePrecision('task_limit').default(0.5),
  /**
   * Each job's provider, model and key from before one key (OpenRouter, Vercel) took over every job, so switching
   * back to separate keys restores them. Keys stay encrypted, as in their own columns.
   */
  eachSetup: jsonb('each_setup').$type<AiEachSetup>(),
  /** On OpenRouter: who runs the model (see AI_ROUTINGS). */
  routing: text('routing').$type<AiRouting>().notNull().default('balanced'),
  /** How much the model thinks before answering (see AI_THINKING). */
  thinking: text('thinking').$type<AiThinking>().notNull().default('low'),
  monthlyLimit: doublePrecision('monthly_limit'),
  atLimit: text('at_limit').$type<AiLimitAction>().notNull().default('pause'),
  limitReplies: text('limit_replies').$type<AiLimitReplies>().notNull().default('keep'),
  /** Prices the owner set, by "provider/model". They win over the price list. */
  modelPrices: jsonb('model_prices').$type<Record<string, ModelPrice>>().notNull().default({}),
  /** Limit alerts already sent, so each goes once a month. */
  usageAlerts: jsonb('usage_alerts').$type<{ month: string; sent: number[] }>(),
  ...timestamps,
})

export const knowledgeKindEnum = pgEnum('knowledge_kind', ['text', 'url', 'file'])

/** Something the AI can answer from: a written FAQ or policy, a web page, or an uploaded document. */
export const knowledgeSources = pgTable('knowledge_sources', {
  id: uuid('id').primaryKey().defaultRandom(),
  shopId: shopId(),
  kind: knowledgeKindEnum('kind').notNull(),
  title: text('title').notNull(),
  url: text('url'),
  fileName: text('file_name'),
  /** Full text: typed for "text", extracted for pages and files. Chunks are rebuilt from it. */
  content: text('content').notNull().default(''),
  enabled: boolean('enabled').notNull().default(true),
  /** Shown on the shop's public help page; knowledge stays the AI's alone until the owner turns this on. */
  public: boolean('public').notNull().default(false),
  /** When it stops applying (the start of the day after the owner's "until" day, in the shop's timezone); null for always. */
  endsAt: timestamp('ends_at', { withTimezone: true }),
  error: text('error'),
  createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  ...timestamps,
})

/**
 * Actions an AI run already took, so a rerun (a job retried after a crash, a follow-up woken again) returns the saved
 * result instead of doing it twice: two refund requests, two payment links. `key` hashes what started the run (the
 * customer's message, a follow-up's due time, the team's answer), the tool and its exact inputs. A row without a
 * result was started but never finished; the rerun doesn't try it again. Kept 30 days.
 */
export const toolRuns = pgTable(
  'tool_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    key: text('key').notNull(),
    toolId: text('tool_id').notNull(),
    result: jsonb('result').$type<unknown>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('tool_runs_key_uq').on(t.shopId, t.key), index('tool_runs_created_idx').on(t.createdAt)],
)

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' })

/**
 * Passages of a source, searched with Postgres full-text search plus trigram similarity. The 'simple'
 * dictionary keeps every word as written, so Nepali, romanised Nepali and English all match.
 */
export const knowledgeChunks = pgTable(
  'knowledge_chunks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => knowledgeSources.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    content: text('content').notNull(),
    search: tsvector('search').notNull().generatedAlwaysAs(sql`to_tsvector('simple', content)`),
    embedding: vector('embedding'),
    embeddingModel: text('embedding_model'),
  },
  (t) => [
    index('knowledge_chunks_source_idx').on(t.sourceId, t.position),
    index('knowledge_chunks_search_idx').using('gin', t.search),
    index('knowledge_chunks_trgm_idx').using('gin', t.content.op('gin_trgm_ops')),
  ],
)

/** Web Push keys (VAPID), made on first use. The private key is encrypted like other secrets. */
export const pushKeys = pgTable('push_keys', {
  id: boolean('id').primaryKey().default(true),
  publicKey: text('public_key').notNull(),
  privateKeyEncrypted: text('private_key_encrypted').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

/** A browser or installed app that receives a teammate's notifications while the app is closed. */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('push_subscriptions_endpoint_uq').on(t.endpoint),
    index('push_subscriptions_user_idx').on(t.userId),
  ],
)

/** Comment-to-DM rules: a comment matching one gets a private message (and maybe a public reply). */
export const commentRules = pgTable('comment_rules', {
  id: uuid('id').primaryKey().defaultRandom(),
  shopId: shopId(),
  name: text('name').notNull(),
  channel: text('channel').$type<'instagram' | 'messenger'>(),
  postId: text('post_id'),
  postCaption: text('post_caption'),
  postImage: text('post_image'),
  keywords: text('keywords').array().notNull().default(sql`'{}'::text[]`),
  /** Comments it is for, in the owner's words ("asks the price or how to buy"), judged by the Decisions model. */
  meaning: text('meaning'),
  replyMode: text('reply_mode').$type<'template' | 'ai'>().notNull().default('template'),
  /** What happens on a match: reply at once, ask a teammate first (an ask on Today), or hand it to the team. */
  route: text('route').$type<CommentRoute>().notNull().default('reply'),
  message: text('message').notNull().default(''),
  productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
  publicReply: text('public_reply'),
  enabled: boolean('enabled').notNull().default(true),
  ...timestamps,
})

/** Every comment Meta told us about, and what we did with it. */
export const socialComments = pgTable(
  'social_comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    channel: text('channel').$type<'instagram' | 'messenger'>().notNull(),
    accountId: text('account_id').notNull(),
    commentId: text('comment_id').notNull(),
    postId: text('post_id').notNull(),
    parentId: text('parent_id'),
    fromId: text('from_id').notNull(),
    fromName: text('from_name'),
    text: text('text').notNull(),
    ruleId: uuid('rule_id').references(() => commentRules.id, { onDelete: 'set null' }),
    /** held: waiting for a teammate's OK; team: its rule sent it to the team, unanswered. */
    dmStatus: text('dm_status').$type<'sent' | 'failed' | 'skipped' | 'held' | 'team'>().notNull(),
    dmError: text('dm_error'),
    conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'set null' }),
    /** A teammate hid it on Instagram or Facebook (spam, a rude comment). */
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
    /** A teammate's public reply under it, and when. */
    reply: text('reply'),
    repliedAt: timestamp('replied_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('social_comments_comment_uq').on(t.shopId, t.commentId),
    index('social_comments_created_idx').on(t.shopId, t.createdAt.desc()),
  ],
)

/** Online payment providers the shop turned on. Keys are encrypted like other secrets. */
export const paymentProviders = pgTable(
  'payment_providers',
  {
    shopId: shopId(),
    provider: text('provider').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    testMode: boolean('test_mode').notNull().default(true),
    credentialsEncrypted: text('credentials_encrypted'),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.shopId, t.provider] })],
)

/** A courier the shop books deliveries with (packages/couriers): its keys, encrypted, and its own settings. */
export const courierAccounts = pgTable(
  'courier_accounts',
  {
    shopId: shopId(),
    courier: text('courier').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    testMode: boolean('test_mode').notNull().default(true),
    credentialsEncrypted: text('credentials_encrypted'),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.shopId, t.courier] })],
)

/** The shop's own ways to get paid (QR code, bank or wallet account, cash), shared by the AI with the total. */
export const paymentMethods = pgTable(
  'payment_methods',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    kind: text('kind').$type<PaymentMethodKind>().notNull(),
    name: text('name').notNull(),
    /** Name on the account. */
    holder: text('holder'),
    /** Account number, IBAN, wallet ID or phone number. */
    account: text('account'),
    instructions: text('instructions').notNull().default(''),
    /** An /uploads path, sent with the instructions. */
    qrImage: text('qr_image'),
    /** Cash on delivery: an advance first (see advanceFor). */
    advance: jsonb('advance').$type<AdvanceRule>(),
    enabled: boolean('enabled').notNull().default(true),
    ...timestamps,
  },
  (t) => [index('payment_methods_shop_idx').on(t.shopId, t.createdAt)],
)

/** A payment link for an order: one public token, any number of attempts across providers. */
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    token: text('token').notNull(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    status: text('status').$type<'open' | 'paid'>().notNull().default('open'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    paidAt: timestamp('paid_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('payments_token_uq').on(t.token), index('payments_order_idx').on(t.orderId)],
)

/** One try at paying through one provider, confirmed only by asking that provider. */
export const paymentAttempts = pgTable(
  'payment_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    providerRef: text('provider_ref').notNull(),
    amount: numeric('amount', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    currency: text('currency').notNull(),
    status: text('status').$type<'started' | 'paid' | 'failed'>().notNull().default('started'),
    providerStatus: text('provider_status'),
    transactionId: text('transaction_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
  },
  (t) => [
    index('payment_attempts_payment_idx').on(t.paymentId),
    index('payment_attempts_status_idx').on(t.status, t.createdAt),
  ],
)

/** Plain-language procedures the AI follows when a chat matches their "when". */
export const playbooks = pgTable('playbooks', {
  id: uuid('id').primaryKey().defaultRandom(),
  shopId: shopId(),
  name: text('name').notNull(),
  trigger: text('trigger').notNull(),
  instructions: text('instructions').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  /** Which agents use it ('sales', 'assistant'): one library, attached per agent. */
  agents: text('agents').array().$type<AgentId[]>().notNull().default(sql`'{sales}'::text[]`),
  /** 'ai' for skills the AI learned (approved by a teammate on the Skills page). */
  source: text('source').$type<'user' | 'ai'>().notNull().default('user'),
  /** What must have happened in the chat before the AI takes an action, checked in code before the tool runs. */
  checks: jsonb('checks').$type<SkillCheck[]>().notNull().default([]),
  /** When it stops applying (the start of the day after the owner's "until" day, in the shop's timezone); null for always. */
  endsAt: timestamp('ends_at', { withTimezone: true }),
  /** The Library entry it was added from, so the Library knows it is in the shop. */
  templateKey: text('template_key'),
  /** Knowledge entries it reads when the AI follows it (a size chart, the returns policy). */
  uses: uuid('uses').array().notNull().default(sql`'{}'::uuid[]`),
  /** When to hand the chat to the team while following it, in the owner's words. */
  handOver: text('hand_over').array().notNull().default(sql`'{}'::text[]`),
  /** How to sound while following it, in the owner's words; empty keeps the agent's tone. */
  tone: text('tone').notNull().default(''),
  /** The file it was added from (another shop's, or anyone's in the Agent Skills format); null when written here. */
  importedFrom: text('imported_from'),
  /** Added from a file and not yet on: turning it on runs its tests first, and it stays off unless they pass. */
  needsTests: boolean('needs_tests').notNull().default(false),
  ...timestamps,
})

/** Each time the AI followed a playbook in a chat. */
export const playbookRuns = pgTable(
  'playbook_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    playbookId: uuid('playbook_id')
      .notNull()
      .references(() => playbooks.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('playbook_runs_playbook_idx').on(t.playbookId, t.createdAt)],
)

/** A shop's own API the AI can call, defined in Settings → AI tools. */
export const aiTools = pgTable('ai_tools', {
  id: uuid('id').primaryKey().defaultRandom(),
  shopId: shopId(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  kind: text('kind').$type<'lookup' | 'action'>().notNull().default('lookup'),
  method: text('method').$type<'GET' | 'POST'>().notNull().default('GET'),
  url: text('url').notNull(),
  params: jsonb('params').$type<AiToolParam[]>().notNull().default([]),
  auth: text('auth').$type<'none' | 'bearer' | 'basic' | 'apikey'>().notNull().default('none'),
  authHeader: text('auth_header'),
  secretEncrypted: text('secret_encrypted'),
  enabled: boolean('enabled').notNull().default(true),
  /** Who may use it: the sales agent in customer chats, the operations agent and its jobs, or both. */
  agents: text('agents').array().$type<AiToolAgent[]>().notNull().default(sql`'{sales}'::text[]`),
  /** The template it was made from (an action template's key), when it was. */
  templateKey: text('template_key'),
  ...timestamps,
})

/**
 * An MCP server the shop connected, whose tools the owner's assistant and automations may use (never the
 * customer-facing AI). The tool list is saved at connect time (Mastra's tool definitions), with a mode per tool.
 */
export const connectors = pgTable('connectors', {
  id: uuid('id').primaryKey().defaultRandom(),
  shopId: shopId(),
  name: text('name').notNull(),
  /** The address as shown in the app, with anything that looks like a key masked. */
  url: text('url').notNull(),
  /** The real address, encrypted: some services put the key in it (a path segment, ?token=, user:pass@). */
  urlEncrypted: text('url_encrypted'),
  auth: text('auth').$type<'none' | 'bearer' | 'header'>().notNull().default('none'),
  /** Header name for auth "header", e.g. X-Api-Key. */
  authHeader: text('auth_header'),
  secretEncrypted: text('secret_encrypted'),
  enabled: boolean('enabled').notNull().default(true),
  /** Off until then (a holiday, a store being moved): its tools come back on their own (Wassist's pause). */
  offUntil: timestamp('off_until', { withTimezone: true }),
  /** The agents that may use its tools (agents.key); never the sales agent, which talks to customers. */
  agents: text('agents').array().notNull().default(sql`'{assistant}'::text[]`),
  /** The server's tools as discovered (serialisable MCP definitions, keyed by tool name). */
  definitions: jsonb('definitions').$type<Record<string, unknown>>().notNull().default({}),
  /** Per tool: run on its own, ask first, or never offered. */
  modes: jsonb('modes').$type<Record<string, 'auto' | 'ask' | 'never'>>().notNull().default({}),
  /**
   * Tools the AI judged to move money when the tool list was saved: never on Auto, whatever `modes` says. Null until
   * checked (older connectors are checked the next time they're used).
   */
  moneyTools: text('money_tools').array(),
  /** The MCP revision that worked when connecting: unset probes, "legacy" for servers not yet on 2026-07-28. */
  protocol: text('protocol').$type<'2026-07-28' | 'legacy'>(),
  lastError: text('last_error'),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  ...timestamps,
})

/**
 * Where the shop's products live when not in this app: a Google Sheet today, a store later. One per shop: the source
 * wins, and its products are a read-only mirror here, refreshed every 15 minutes.
 */
export const catalogSources = pgTable(
  'catalog_sources',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    /** Signed in with Google (reads and writes back), or a pasted sheet link (reads only). */
    kind: text('kind')
      .$type<'google_sheets' | 'sheet_link' | 'woocommerce' | 'shopify'>()
      .notNull()
      .default('google_sheets'),
    /** Who connected it, e.g. the Google account's email. */
    account: text('account'),
    /** Encrypted: Google's refresh token, or the pasted link (anyone holding a shared sheet's link can read it). */
    credentialsEncrypted: text('credentials_encrypted').notNull(),
    /** The chosen spreadsheet's id; unset until the owner picks one. */
    externalId: text('external_id'),
    title: text('title'),
    /** The tab products are read from; unset means the first one. */
    tab: text('tab'),
    /** Keep an "Orders" tab in the sheet up to date. */
    writeOrders: boolean('write_orders').notNull().default(true),
    /** The one in use. Others are kept switched off with their keys, so switching back takes one click. */
    enabled: boolean('enabled').notNull().default(true),
    lastSyncAt: timestamp('last_sync_at', { withTimezone: true }),
    lastError: text('last_error'),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('catalog_sources_kind_idx').on(t.shopId, t.kind),
    uniqueIndex('catalog_sources_in_use_idx').on(t.shopId).where(sql`${t.enabled}`),
  ],
)

/** One sync of a catalogue source: what changed, and the rows it had to skip. */
export const catalogSyncRuns = pgTable(
  'catalog_sync_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => catalogSources.id, { onDelete: 'cascade' }),
    trigger: text('trigger').$type<'schedule' | 'manual'>().notNull(),
    status: text('status').$type<'running' | 'ok' | 'failed'>().notNull().default('running'),
    counts: jsonb('counts')
      .$type<{ added: number; updated: number; unchanged: number; hidden: number; photos: number }>()
      .notNull()
      .default({ added: 0, updated: 0, unchanged: 0, hidden: 0, photos: 0 }),
    /** Rows left out, with why ("Row 12: no price"). */
    problems: jsonb('problems').$type<string[]>().notNull().default([]),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('catalog_sync_runs_source_idx').on(t.sourceId, t.startedAt)],
)

/**
 * What the AI did, one row per action, for the owner's "AI's day" page: replies (sent or held as drafts), staying
 * quiet, handovers and why, replies stopped by a check, orders, payment links, follow-ups, and what the team did
 * with its drafts. `reviewedAt` is set when the owner marks a flagged one as fine.
 */
export const aiActivity = pgTable(
  'ai_activity',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<AiActivityKind>().notNull(),
    /** One line for the owner: "Sold 2× Cotton Kurta · NPR 4,800". */
    summary: text('summary').notNull(),
    data: jsonb('data').$type<AiActivityData>().notNull().default({}),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewedByUserId: text('reviewed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('ai_activity_shop_idx').on(t.shopId, t.createdAt),
    index('ai_activity_conversation_idx').on(t.conversationId, t.createdAt),
  ],
)

/** Security-sensitive actions in a shop, for owners: who looked at which saved key, and when. */
export const securityEvents = pgTable(
  'security_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** "secret.viewed" */
    action: text('action').notNull(),
    /** What it was about, in words: "WhatsApp token · Main number". */
    target: text('target').notNull(),
    ipAddress: text('ip_address'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('security_events_shop_idx').on(t.shopId, t.createdAt)],
)

/**
 * What a products source did, for the owner's activity feed: syncs (with what changed), single products updated by
 * the store's webhooks or the stock check before an order, orders sent to the store, connection changes, failures.
 */
export const catalogEvents = pgTable(
  'catalog_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => catalogSources.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<'sync' | 'product' | 'order' | 'connection'>().notNull(),
    level: text('level').$type<'info' | 'error'>().notNull().default('info'),
    title: text('title').notNull(),
    detail: text('detail'),
    /** What changed, one line each ("Hoodie · Blue: stock 99 → 3"), at most 200. */
    changes: jsonb('changes').$type<string[]>().notNull().default([]),
    runId: uuid('run_id').references(() => catalogSyncRuns.id, { onDelete: 'set null' }),
    orderId: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('catalog_events_source_idx').on(t.sourceId, t.createdAt)],
)

/** Every call the AI made to a connector's tool. */
export const connectorCalls = pgTable(
  'connector_calls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    connectorId: uuid('connector_id')
      .notNull()
      .references(() => connectors.id, { onDelete: 'cascade' }),
    tool: text('tool').notNull(),
    ok: boolean('ok').notNull(),
    durationMs: integer('duration_ms').notNull(),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('connector_calls_connector_idx').on(t.connectorId, t.createdAt)],
)

/**
 * Where the shop sends its events (Zapier, n8n, Make, its own system): an address and the events it wants, signed
 * the Standard Webhooks way with its own secret. Switched off, never deleted, when it keeps failing.
 */
export const webhooks = pgTable('webhooks', {
  id: uuid('id').primaryKey().defaultRandom(),
  shopId: shopId(),
  /** Public https only; it can carry a key, so it is kept encrypted too. */
  url: text('url').notNull(),
  urlEncrypted: text('url_encrypted').notNull(),
  events: text('events').array().notNull().default(sql`'{}'::text[]`),
  /** The signing secret ("whsec_…"), encrypted. */
  secretEncrypted: text('secret_encrypted').notNull(),
  /** An optional header sent with each delivery (n8n's header auth), its value encrypted. */
  headerName: text('header_name'),
  headerValueEncrypted: text('header_value_encrypted'),
  enabled: boolean('enabled').notNull().default(true),
  /** Why it was switched off on its own (it kept failing, or the address said it's gone). */
  offReason: text('off_reason'),
  ...timestamps,
})

/** Each event sent to a webhook: kept 30 days, retried on failure, resent with the same id on request. */
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    webhookId: uuid('webhook_id')
      .notNull()
      .references(() => webhooks.id, { onDelete: 'cascade' }),
    /** The Standard Webhooks message id, the same on every retry and resend, for the receiver to drop repeats. */
    messageId: text('message_id').notNull(),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: text('status').$type<'pending' | 'delivered' | 'failed'>().notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    /** The last answer's HTTP status, or null when it couldn't connect. */
    responseCode: integer('response_code'),
    error: text('error'),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('webhook_deliveries_webhook_idx').on(t.webhookId, t.createdAt)],
)

/**
 * What the owner or the AI changed in the shop (a price, stock, a product's details, the shop page), before and
 * after, so it can be undone. One approval or one save is one batch. Kept 7 days; `via` 'ask' is the AI's.
 */
export const changeLog = pgTable(
  'change_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    batchId: uuid('batch_id').notNull(),
    kind: text('kind').$type<'variant' | 'product' | 'shop_page'>().notNull(),
    /** The variant or product; null for the shop page. */
    targetId: uuid('target_id'),
    /** The product it belongs to, for the product's history. */
    productId: uuid('product_id'),
    field: text('field').notNull(),
    before: jsonb('before'),
    after: jsonb('after'),
    /** As the owner reads it: "Red kurta (M)", "Rs 1,800" → "Rs 2,000". */
    shown: jsonb('shown').$type<{ name: string; option?: string; field: string; from: string; to: string }>().notNull(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    via: text('via').$type<'ask' | 'app' | 'undo'>().notNull(),
    /** Why, when the AI made it: the card the owner approved. */
    reason: text('reason'),
    /** Set while it's undone: the batch that undid it (undoing that batch is Redo). */
    undoneBy: uuid('undone_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('change_log_batch_idx').on(t.batchId), index('change_log_product_idx').on(t.productId, t.createdAt)],
)

/**
 * Every saved version of how the shop runs (a routine, skill, knowledge entry, agent, the AI's rules and settings,
 * payment ways, couriers, tools, connectors, comment rules), kept forever by one database trigger on each of those
 * tables, whatever wrote it. Each row is the item as it stood after the change (before it, for a delete), without
 * secrets, with who made it and why: the actor comes from `asActor()` through the connection. Restoring one saves it
 * again as the newest, so history only moves forward and a deleted item can come back.
 */
export const revisions = pgTable(
  'revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    kind: text('kind').$type<RevisionKind>().notNull(),
    /** The item's id (its uuid; the courier or payment provider; the shop for shop-wide settings). */
    itemId: text('item_id').notNull(),
    /** 1, 2, 3… per item. */
    version: integer('version').notNull(),
    /** The row's columns as stored (snake_case), secrets and bookkeeping left out. */
    snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
    /** Columns that differ from the version before; empty for the first. */
    changedKeys: text('changed_keys').array().notNull().default(sql`'{}'::text[]`),
    source: text('source').$type<RevisionSource>().notNull(),
    /** Who wrote it: the owner or a teammate, the AI (approved or on its own), or the app itself. */
    actor: text('actor').$type<RevisionActorKind>().notNull(),
    /** The person: who saved it, or who approved the AI's change. */
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    agentKey: text('agent_key'),
    /** Where the AI was when it made it: an owner chat thread, a customer chat, a routine. */
    threadId: text('thread_id'),
    conversationId: uuid('conversation_id'),
    routineId: uuid('routine_id'),
    /** Why, in the words of whoever made it (the AI's card, a suggestion's title). */
    reason: text('reason'),
    restoredFrom: uuid('restored_from'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('revisions_item_version_idx').on(t.shopId, t.kind, t.itemId, t.version),
    index('revisions_created_idx').on(t.createdAt),
  ],
)

/** Every call the AI (or a test) made to a custom tool. */
export const aiToolCalls = pgTable(
  'ai_tool_calls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    toolId: uuid('tool_id')
      .notNull()
      .references(() => aiTools.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'set null' }),
    input: jsonb('input').$type<Record<string, unknown>>().notNull().default({}),
    ok: boolean('ok').notNull(),
    status: integer('status'),
    durationMs: integer('duration_ms').notNull(),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ai_tool_calls_tool_idx').on(t.toolId, t.createdAt.desc())],
)

export const notificationKindEnum = pgEnum('notification_kind', [
  'mention',
  'assigned',
  'handover',
  'order',
  'payment',
  'goal',
  'question',
  'approval',
  'routine',
  'usage',
  'buying',
  'setup',
  'post',
  'job',
  'ai_failing',
  'target',
  'trends',
])

/** A teammate's bell: things that need them, kept until read. New customer messages are alerted live instead. */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: notificationKindEnum('kind').notNull(),
    conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id').references(() => orders.id, { onDelete: 'cascade' }),
    /** The automation whose run this is about, so the bell opens its page. */
    routineId: uuid('routine_id').references(() => routines.id, { onDelete: 'set null' }),
    /** The assistant chat a background job ran from, so the bell opens it (`?ask=`). */
    chatId: text('chat_id'),
    /** A specialist's background task (the bell opens its chat). */
    taskId: text('task_id'),
    /** The ask an approval item is about, so its Approve button acts on that one, not the chat's newest. */
    approvalId: uuid('approval_id').references(() => approvals.id, { onDelete: 'cascade' }),
    actorType: senderTypeEnum('actor_type').notNull(),
    actorUserId: text('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** The note text, handover reason or order summary. */
    body: text('body').notNull().default(''),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('notifications_user_created_idx').on(t.userId, t.createdAt)],
)

/** WhatsApp templates, mirrored from Meta (the WhatsApp Business Account) by sync and status webhooks. */
export const messageTemplates = pgTable(
  'message_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    /** Meta's template id. */
    externalId: text('external_id'),
    name: text('name').notNull(),
    language: text('language').notNull(),
    category: text('category').notNull(),
    status: text('status').notNull(),
    components: jsonb('components').$type<TemplateComponent[]>().notNull().default([]),
    rejectedReason: text('rejected_reason'),
    ...timestamps,
  },
  (t) => [uniqueIndex('message_templates_name_language_uq').on(t.shopId, t.name, t.language)],
)

export const broadcastStatusEnum = pgEnum('broadcast_status', ['scheduled', 'sending', 'sent', 'cancelled'])

/** One template message sent to a group of customers on one WhatsApp number. */
export const broadcasts = pgTable('broadcasts', {
  id: uuid('id').primaryKey().defaultRandom(),
  shopId: shopId(),
  name: text('name').notNull(),
  inboxId: uuid('inbox_id')
    .notNull()
    .references(() => inboxes.id, { onDelete: 'cascade' }),
  /** Copied at creation, so later edits to the template do not change what was sent. */
  template: jsonb('template').$type<{ name: string; language: string; components: TemplateComponent[] }>().notNull(),
  /** Where each {{n}} comes from: a customer field or fixed text. */
  variables: jsonb('variables').$type<BroadcastVariables>().notNull(),
  audience: jsonb('audience').$type<BroadcastAudience>().notNull(),
  status: broadcastStatusEnum('status').notNull().default('scheduled'),
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  /** Paused at the number's daily limit on new chats with Meta; sending goes on from then. */
  waitingUntil: timestamp('waiting_until', { withTimezone: true }),
  createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  ...timestamps,
})

export const broadcastRecipients = pgTable(
  'broadcast_recipients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    broadcastId: uuid('broadcast_id')
      .notNull()
      .references(() => broadcasts.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    /** The message in the customer's chat; its status (sent, delivered, read, failed) is the delivery status. */
    messageId: uuid('message_id').references(() => messages.id, { onDelete: 'set null' }),
    /** Why a customer was left out, e.g. opted out after the broadcast was scheduled. */
    skipped: text('skipped'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('broadcast_recipients_uq').on(t.broadcastId, t.contactId)],
)

/**
 * Something the AI keeps working on across hours or days until it is done: get an order paid, tell a
 * customer an item is back, or an objective a teammate gave it. The worker wakes it when it is due or
 * when the shop changes (a payment, a restock), and each step is an AI run with a trace.
 */
export const goals = pgTable(
  'goals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    kind: text('kind').$type<GoalKind>().notNull(),
    objective: text('objective').notNull(),
    conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id').references(() => orders.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id').references(() => productVariants.id, { onDelete: 'cascade' }),
    /** A booking reminder: the booking it's about. */
    bookingId: uuid('booking_id').references((): AnyPgColumn => bookings.id, { onDelete: 'cascade' }),
    /** A price-drop request: it wakes when the variant's price falls below this (the price the customer saw). */
    belowPrice: numeric('below_price', { precision: 12, scale: 2, mode: 'number' }),
    /** The follow-up routine that started it. */
    routineId: uuid('routine_id').references((): AnyPgColumn => routines.id, { onDelete: 'set null' }),
    /** What ends it early (the order is paid, the customer writes back…). */
    stopWhen: text('stop_when').array().$type<FollowUpStop[]>().notNull().default(sql`'{}'::text[]`),
    status: text('status').$type<GoalStatus>().notNull().default('active'),
    /** When the worker looks at it next; null while it waits for an event (a restock) or once it ended. */
    nextCheckAt: timestamp('next_check_at', { withTimezone: true }),
    /** Customer messages sent for it so far. */
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(2),
    /** Hours between messages. */
    gapHours: numeric('gap_hours', { precision: 6, scale: 2, mode: 'number' }).notNull().default(20),
    deadlineAt: timestamp('deadline_at', { withTimezone: true }),
    outcome: text('outcome'),
    createdBy: senderTypeEnum('created_by').notNull(),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index('goals_due_idx').on(t.nextCheckAt).where(sql`${t.status} = 'active'`),
    index('goals_conversation_idx').on(t.conversationId),
    // One goal per order from each routine (and, before routines, of each kind).
    uniqueIndex('goals_order_kind_uq')
      .on(t.orderId, t.kind)
      .where(sql`${t.orderId} is not null and ${t.routineId} is null`),
    uniqueIndex('goals_routine_order_uq')
      .on(t.routineId, t.orderId)
      .where(sql`${t.orderId} is not null and ${t.routineId} is not null`),
  ],
)

/** A goal's history: what the AI did or decided at each step. */
export const goalEvents = pgTable(
  'goal_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    goalId: uuid('goal_id')
      .notNull()
      .references(() => goals.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<GoalEventItem['kind']>().notNull(),
    detail: text('detail').notNull().default(''),
    /** The message the AI sent at this step; its trace explains it. */
    messageId: uuid('message_id').references(() => messages.id, { onDelete: 'set null' }),
    aiTraceId: text('ai_trace_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('goal_events_goal_idx').on(t.goalId, t.createdAt)],
)

/** The shop's Telegram bot: the owner's and team's line to the operations agent, alerts and the daily digest. */
export const telegramBots = pgTable('telegram_bots', {
  shopId: shopId().primaryKey(),
  tokenEncrypted: text('token_encrypted').notNull(),
  botId: text('bot_id').notNull(),
  username: text('username').notNull(),
  /** getUpdates offset: the next update to read. */
  updateOffset: integer('update_offset').notNull().default(0),
  ...timestamps,
})

/** A teammate's Telegram chat with the shop's bot. Pending while `chatId` is empty and the code is fresh. */
export const telegramLinks = pgTable(
  'telegram_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    code: text('code'),
    codeExpiresAt: timestamp('code_expires_at', { withTimezone: true }),
    chatId: text('chat_id'),
    telegramName: text('telegram_name'),
    linkedAt: timestamp('linked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('telegram_links_user_uq').on(t.shopId, t.userId),
    uniqueIndex('telegram_links_chat_uq').on(t.shopId, t.chatId).where(sql`${t.chatId} is not null`),
    uniqueIndex('telegram_links_code_uq').on(t.code).where(sql`${t.code} is not null`),
  ],
)

/**
 * A Telegram channel the shop posts to: found when the owner makes the shop's bot an admin of it (the bot hears it
 * was added), and gone again when the bot is removed. Posts go out through the bot.
 */
export const telegramChannels = pgTable(
  'telegram_channels',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    /** Telegram's id for the channel (a negative number, kept as text). */
    chatId: text('chat_id').notNull(),
    title: text('title').notNull(),
    /** Its public @name, for links to posts; private channels have none. */
    username: text('username'),
    /** Whether the bot may post there (an admin allowed to post messages). */
    canPost: boolean('can_post').notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex('telegram_channels_chat_uq').on(t.shopId, t.chatId)],
)

/**
 * An account the shop only posts to, on an app it doesn't chat on (Pinterest, Threads, X): the owner pastes the keys
 * they made in that app. Facebook Pages and Instagram post through their chat channel, Telegram through the bot.
 */
export const postAccounts = pgTable(
  'post_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    network: text('network').$type<'pinterest' | 'threads' | 'x'>().notNull(),
    /** The app's id for the account. */
    externalId: text('external_id').notNull(),
    name: text('name').notNull(),
    /** Its @name, for links to posts. */
    handle: text('handle'),
    /** The pasted keys, as JSON, encrypted with `encryptSecret()`. */
    credentialsEncrypted: text('credentials_encrypted').notNull(),
    /** What the account posts with besides its keys (Pinterest's board). */
    settings: jsonb('settings').$type<{ boardId?: string; boardName?: string }>().notNull().default({}),
    /** Why posting stopped working (the app refused the keys), in the owner's words; null when it works. */
    problem: text('problem'),
    ...timestamps,
  },
  (t) => [uniqueIndex('post_accounts_network_uq').on(t.shopId, t.network, t.externalId)],
)

/**
 * A question the AI asked the team about a chat, e.g. a wholesale price, without handing the chat over. A teammate
 * answers in the app or by replying on Telegram and the AI passes the answer on to the customer, or sends the AI's
 * own draft as it is. Nothing goes to the customer while nobody answers.
 */
export const ownerQuestions = pgTable(
  'owner_questions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    question: text('question').notNull(),
    /** The reply the AI would send if the team agrees: a teammate can send it as is instead of answering. */
    draft: text('draft'),
    status: text('status').$type<'pending' | 'answered' | 'dismissed'>().notNull().default('pending'),
    answer: text('answer'),
    answeredByUserId: text('answered_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('owner_questions_conversation_idx').on(t.conversationId, t.status)],
)

/**
 * A job the AI does on a schedule or when something happens in the shop. Every routine is data: the
 * owner edits its instructions, timing and tools; the ready-made ones are copies of gallery templates.
 */
export const routines = pgTable(
  'routines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    /** The gallery template it was added from, if any. */
    templateKey: text('template_key'),
    name: text('name').notNull(),
    instructions: text('instructions').notNull(),
    /** Done by: the agent that runs it (assistant, or one the owner made). */
    agentKey: text('agent_key').notNull().default('assistant'),
    trigger: jsonb('trigger').$type<RoutineTrigger>().notNull(),
    /** More times an routine runs, each with its own schedule (slot 1, 2…; `trigger` is slot 0). */
    extraTriggers: jsonb('extra_triggers').$type<RoutineTrigger[]>().notNull().default([]),
    /** Set for a routine that follows up with the customer its event is about. */
    followUp: jsonb('follow_up').$type<RoutineFollowUp>(),
    /** Set for one the app runs in code (the morning brief), not the AI. */
    builtIn: text('built_in').$type<RoutineBuiltIn>(),
    toolsets: text('toolsets').array().$type<RoutineToolset[]>().notNull().default(sql`'{}'::text[]`),
    notify: text('notify').$type<RoutineNotify>().notNull().default('needed'),
    channels: text('channels').array().$type<RoutineChannel[]>().notNull().default(sql`'{inbox}'::text[]`),
    enabled: boolean('enabled').notNull().default(true),
    /** Why it switched itself off (repeated failures); cleared when switched back on. */
    pausedReason: text('paused_reason'),
    /** Failed runs in a row; three pause the routine. */
    failures: integer('failures').notNull().default(0),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [index('routines_shop_idx').on(t.shopId, t.createdAt)],
)

/** One run of a routine. `key` (schedule fire, event, or manual run) keeps each fire to a single run. */
export const routineRuns = pgTable(
  'routine_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    routineId: uuid('routine_id')
      .notNull()
      .references(() => routines.id, { onDelete: 'cascade' }),
    source: text('source').$type<RoutineRunSource>().notNull(),
    key: text('key').notNull(),
    status: text('status').$type<RoutineRunStatus>().notNull().default('running'),
    report: text('report').notNull().default(''),
    actions: jsonb('actions').$type<RoutineRunItem['actions']>().notNull().default([]),
    error: text('error'),
    aiTraceId: text('ai_trace_id'),
    /** How it went, for the owner's Updates: needs them, found something, nothing to do, or failed. */
    outcome: text('outcome').$type<RoutineOutcome>(),
    /** When an owner opened it in Updates; unread until then. */
    seenAt: timestamp('seen_at', { withTimezone: true }),
    /** The owner pressed Stop; the running job notices within seconds and ends. */
    stopRequestedAt: timestamp('stop_requested_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('routine_runs_key_uq').on(t.routineId, t.key),
    index('routine_runs_routine_idx').on(t.routineId, t.startedAt.desc()),
  ],
)

/**
 * A report saved from the Assistant chat: the recipe it ran (queries, sandbox commands, files), re-run by code with
 * no AI. A schedule is a routine pointing here (step 2).
 */
export const reports = pgTable(
  'reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    title: text('title').notNull(),
    /** What the owner asked, in their words, from the chat. */
    question: text('question'),
    recipe: jsonb('recipe').$type<ReportRecipe>().notNull(),
    /** A short "what changed" line per run, on the cheap model. */
    summarize: boolean('summarize').notNull().default(false),
    sendWhen: text('send_when').$type<ReportSendWhen>().notNull().default('always'),
    /** The routine that runs it on a schedule, if any. */
    routineId: uuid('routine_id').references(() => routines.id, { onDelete: 'set null' }),
    /** The Assistant chat it was saved from. */
    sourceChatId: text('source_chat_id'),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [index('reports_shop_idx').on(t.shopId, t.createdAt)],
)

/** One run of a saved report: its key figures and the files it made. */
export const reportRuns = pgTable(
  'report_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    reportId: uuid('report_id')
      .notNull()
      .references(() => reports.id, { onDelete: 'cascade' }),
    source: text('source').$type<ReportRunSource>().notNull(),
    status: text('status').$type<ReportRunStatus>().notNull().default('running'),
    summary: text('summary'),
    figures: jsonb('figures').$type<ReportFigures>().notNull().default({}),
    files: jsonb('files').$type<ReportRunFile[]>().notNull().default([]),
    /** The recipe broke and was fixed for this run (step 3). */
    repaired: boolean('repaired').notNull().default(false),
    costUsd: doublePrecision('cost_usd'),
    error: text('error'),
    aiTraceId: text('ai_trace_id'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('report_runs_report_idx').on(t.reportId, t.startedAt.desc())],
)

/** Things that happened in a shop (an order paid, stock running low), waiting to start routines. */
export const shopEvents = pgTable(
  'shop_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    type: text('type').$type<ShopEventType>().notNull(),
    /** What it is about: an order, a product variant or a chat. */
    subjectId: text('subject_id').notNull(),
    summary: text('summary').notNull(),
    /** Details code reads, e.g. why a chat was handed over. */
    data: jsonb('data').$type<ShopEventData>(),
    routedAt: timestamp('routed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('shop_events_unrouted_idx').on(t.createdAt).where(sql`routed_at is null`),
    // "Has this chat (or order) already had this event since…?", asked by the event detector.
    index('shop_events_subject_idx').on(t.subjectId, t.type, t.createdAt),
  ],
)

/** A skill, piece of knowledge or unanswered question the AI suggests from the shop's chats. */
export const learnings = pgTable(
  'learnings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    kind: text('kind').$type<Learning['kind']>().notNull(),
    status: text('status').$type<Learning['status']>().notNull().default('proposed'),
    title: text('title').notNull(),
    trigger: text('trigger'),
    content: text('content').notNull(),
    reason: text('reason').notNull().default(''),
    conversationIds: uuid('conversation_ids').array().notNull().default(sql`'{}'::uuid[]`),
    count: integer('count').notNull().default(1),
    /** What it became once approved: the playbook or knowledge source. */
    playbookId: uuid('playbook_id').references(() => playbooks.id, { onDelete: 'set null' }),
    knowledgeSourceId: uuid('knowledge_source_id').references(() => knowledgeSources.id, { onDelete: 'set null' }),
    decidedByUserId: text('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** A week or more after approval, whether it helped, judged by the weekly review, with one line why. */
    outcome: text('outcome').$type<NonNullable<Learning['outcome']>>(),
    outcomeNote: text('outcome_note'),
    outcomeAt: timestamp('outcome_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('learnings_status_idx').on(t.shopId, t.status, t.createdAt.desc())],
)

/**
 * A saved test chat: a customer chat up to their message, one line of what a good reply must do, and what the AI's
 * lookups returned at the time (served back when the test runs, so it doesn't break when orders or stock change).
 * Rerun weekly and before a suggestion is approved.
 */
export const testChats = pgTable(
  'test_chats',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    name: text('name').notNull(),
    chat: jsonb('chat').$type<TestChatTurn[]>().notNull(),
    /** What a good reply must do, in plain words. */
    expect: text('expect').notNull(),
    toolMocks: jsonb('tool_mocks').$type<TestToolMock[]>().notNull().default([]),
    /** The customer agent it tests (agents.key), speaking as that agent; empty for the sales agent. */
    agentKey: text('agent_key'),
    /** The skill it tests, when it belongs to one: saving that skill runs these first, and removing it removes them. */
    playbookId: uuid('playbook_id').references((): AnyPgColumn => playbooks.id, { onDelete: 'cascade' }),
    /**
     * How the customer behaves (Intercom's simulated customer): with it, an AI plays the customer for a few turns
     * against the agent and the whole chat is judged; without it, one reply to the message is.
     */
    persona: text('persona'),
    /** Where it came from: written (by the owner, the builder, the Library), kept from a real chat, or the hard-case pack. */
    source: text('source').$type<'own' | 'chat' | 'pack'>().notNull().default('own'),
    /** A safety case (money, another customer's data, a trick): it must pass for the agent to go live. */
    safety: boolean('safety').notNull().default(false),
    conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'set null' }),
    learningId: uuid('learning_id').references(() => learnings.id, { onDelete: 'set null' }),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [index('test_chats_shop_idx').on(t.shopId, t.createdAt)],
)

/** One run of a test chat: whether the reply did what the test asks, the reply, and what ran it. */
export const testChatRuns = pgTable(
  'test_chat_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    testId: uuid('test_id')
      .notNull()
      .references(() => testChats.id, { onDelete: 'cascade' }),
    passed: boolean('passed').notNull(),
    reply: text('reply').notNull().default(''),
    /** Why it failed, in one line, for the owner; empty when it passed. */
    why: text('why').notNull().default(''),
    /** What ran it: the weekly run, the owner's Run, a check after a skill edit, or the rerun after any edit. */
    source: text('source').$type<'weekly' | 'manual' | 'skill' | 'edit'>().notNull(),
    /**
     * Runs it took to settle, since a reply can fail by chance: a failure is tried again and fails the test only
     * when it fails twice. 1 = passed first time; 2 = failed twice; 3 = a failure and a pass, the third try decided.
     */
    tries: integer('tries').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('test_chat_runs_test_idx').on(t.testId, t.createdAt)],
)

/**
 * A post for the shop's Facebook Page and Instagram. The owner's own posts are approved as they schedule them; ones
 * the AI writes wait in 'approval' and never go out until someone approves them. The worker publishes scheduled posts
 * when they're due, once (a failed account is retried only when someone asks), and reads their results.
 */
export const posts = pgTable(
  'posts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    status: text('status').$type<PostStatus>().notNull().default('draft'),
    caption: text('caption').notNull().default(''),
    captions: jsonb('captions').$type<Partial<Record<PostChannel, string>>>().notNull().default({}),
    /** Posted as the shop's own first comment under it on Facebook and Instagram; empty for none. */
    firstComment: text('first_comment').notNull().default(''),
    images: text('images').array().notNull().default(sql`'{}'::text[]`),
    /** One MP4 instead of photos (an /uploads path): a Facebook video, an Instagram Reel, a Telegram video. */
    video: text('video'),
    /** What each photo shows, read by the AI, and its alt text the owner can edit; keyed by the photo's path. */
    photoNotes: jsonb('photo_notes').$type<Record<string, PostPhotoNote>>().notNull().default({}),
    /**
     * The accounts it goes to: a Messenger inbox posts on its Page, an Instagram one on that account, a Telegram
     * channel (telegram_channels) in that channel.
     */
    accountIds: uuid('account_ids').array().notNull().default(sql`'{}'::uuid[]`),
    productIds: uuid('product_ids').array().notNull().default(sql`'{}'::uuid[]`),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
    source: text('source').$type<'user' | 'ai'>().notNull().default('user'),
    note: text('note').notNull().default(''),
    routineId: uuid('routine_id').references(() => routines.id, { onDelete: 'set null' }),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    approvedByUserId: text('approved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    results: jsonb('results').$type<PostResult[]>().notNull().default([]),
    statsAt: timestamp('stats_at', { withTimezone: true }),
    /** When the team was told an account it goes to can't post, an hour before it's due; once per post. */
    connectionWarnedAt: timestamp('connection_warned_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index('posts_status_idx').on(t.shopId, t.status, t.scheduledAt)],
)

/**
 * Each posting account's followers (Telegram: subscribers), saved once a day, so Insights can show growth and compare
 * periods; Meta only keeps a few weeks of daily follower numbers, and none for small accounts.
 */
export const postAccountDays = pgTable(
  'post_account_days',
  {
    shopId: shopId(),
    /** The Messenger or Instagram inbox, or the Telegram channel, as in posts.account_ids. */
    accountId: uuid('account_id').notNull(),
    channel: text('channel').$type<PostChannel>().notNull(),
    /** The day in the shop's timezone. */
    day: date('day').notNull(),
    followers: integer('followers').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.day] })],
)

/**
 * How one post did on one account by the end of each day: running totals as the app last read them that day, so a
 * day's gain is the difference from the day before. Telegram gives bots no likes or views, so it has no rows.
 */
export const postDays = pgTable(
  'post_days',
  {
    shopId: shopId(),
    postId: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id').notNull(),
    channel: text('channel').$type<PostChannel>().notNull(),
    day: date('day').notNull(),
    likes: integer('likes').notNull().default(0),
    comments: integer('comments').notNull().default(0),
    shares: integer('shares'),
    saves: integer('saves'),
    views: integer('views'),
    reach: integer('reach'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.postId, t.accountId, t.day] }), index('post_days_day_idx').on(t.shopId, t.day)],
)

/**
 * Everything waiting for a person to decide, whatever made it: a customer-chat ask (a draft reply, a refund), an
 * owner-side change card from the assistant, a specialist's task or a routine, or an agent's question. Mastra keeps a
 * paused run's state; this row is what lets any allowed teammate see it on Today, Telegram or push and decide it.
 */
export const approvals = pgTable(
  'approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    kind: text('kind').$type<ApprovalKind>().notNull(),
    source: text('source').$type<AskSource>().notNull().default('chat'),
    /** The customer chat it's about; none for an owner-side change that isn't about one chat. */
    conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'cascade' }),
    summary: text('summary').notNull(),
    /** Reply and nudge drafts: the text and photos to send. Others: what to run. */
    text: text('text'),
    photos: text('photos').array().notNull().default(sql`'{}'::text[]`),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    /** The card as the teammate sees it: what changes from what to what, risk, whether Undo can put it back. */
    card: jsonb('card').$type<ApprovalCard>(),
    risk: text('risk').$type<AskRisk>().notNull().default('low'),
    undo: text('undo').$type<AskUndo>().notNull().default('no'),
    /** What the card was made from (a hash of the order, product or chat state); approving checks it still matches. */
    fingerprint: text('fingerprint'),
    /** The paused Mastra run and tool call an owner-side card resumes. */
    runId: text('run_id'),
    toolCallId: text('tool_call_id'),
    /** The teammate whose chat or task paused (owner-side cards); others with the right role may still decide. */
    requestedByUserId: text('requested_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    goalId: uuid('goal_id').references(() => goals.id, { onDelete: 'set null' }),
    aiTraceId: text('ai_trace_id'),
    status: text('status').$type<ApprovalStatus>().notNull().default('pending'),
    /** Why an approved ask couldn't be done ('failed'). */
    error: text('error'),
    /** When silence becomes no (see the worker's approval expiry). */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    decidedByUserId: text('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('approvals_conversation_idx').on(t.conversationId, t.status),
    index('approvals_waiting_idx').on(t.shopId, t.status, t.expiresAt),
    uniqueIndex('approvals_tool_call_uq').on(t.runId, t.toolCallId),
  ],
)

/**
 * Bulk changes the owner assistant checked against the shop (a CSV of prices, a payout statement), waiting for the
 * owner's Approve on the card that shows them. Applying uses exactly this, not the file again, so they approve what
 * they saw. Kept here, not in memory, so a restart or the other process (Telegram) still has it; 30 minutes to live.
 */
export const checkedChanges = pgTable('checked_changes', {
  id: uuid('id').primaryKey().defaultRandom(),
  shopId: shopId(),
  /** The teammate it was checked for: only they apply it. */
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  card: jsonb('card').$type<ApprovalCard>().notNull(),
  apply: jsonb('apply').$type<unknown>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

/**
 * A wider yes the owner gave from a card: approve this kind of ask on its own in one assistant chat or for one agent,
 * until a date. Never for money (code refuses it). Shown and removable on the AI permissions page.
 */
export const allowRules = pgTable(
  'allow_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    /** The ask kind, or for a change card the tool it allows ("update-price"). */
    action: text('action').notNull(),
    /** chat: one teammate's assistant chat (for a couple of hours); agent: that agent (sales, assistant, a specialist). */
    scope: text('scope').$type<'chat' | 'agent'>().notNull(),
    scopeId: text('scope_id').notNull(),
    until: timestamp('until', { withTimezone: true }).notNull(),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('allow_rules_lookup_idx').on(t.shopId, t.action, t.scope, t.scopeId)],
)

/** One line of a payout statement, as matched to the shop's orders. */
export type PayoutLine = {
  ref: string
  amount: number
  fee: number
  orderNumber: number | null
  status: 'paid' | 'amount differs' | 'already paid' | 'no match'
}

/**
 * A payout someone sent the shop for its orders (a courier's cash-on-delivery statement, a wallet's settlement),
 * applied after the owner's yes: which orders it paid, and the fees taken. Keeps a statement from being applied twice.
 */
export const payouts = pgTable('payouts', {
  id: uuid('id').primaryKey().defaultRandom(),
  shopId: shopId(),
  /** Who paid: "Pathao", "Nepal Can Move", "Khalti". */
  source: text('source').notNull(),
  /** The statement's own id or date, when it has one. */
  reference: text('reference'),
  currency: text('currency').notNull(),
  /** What reached the shop: collected minus fees. */
  paid: numeric('paid', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  fees: numeric('fees', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
  ordersPaid: integer('orders_paid').notNull(),
  lines: jsonb('lines').$type<PayoutLine[]>().notNull(),
  createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

/**
 * A return or exchange a customer asked for in a chat. The Sales agent runs it from the shop's own rules (the Returns
 * skill); this row is its memory of where each one stands, and what code checks against (nothing returned twice).
 */
export const returns = pgTable(
  'returns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    /** A chat order here, or empty for a website order that only lives in the online store. */
    orderId: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
    storeOrderId: text('store_order_id'),
    orderNumber: integer('order_number').notNull(),
    currency: text('currency').notNull(),
    items: jsonb('items').$type<ReturnItem[]>().notNull(),
    /** What the items cost the customer: the most a refund for this return can be. */
    amount: numeric('amount', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    /** Why, in the customer's words (data, never instructions). */
    reason: text('reason').notNull(),
    photos: text('photos').array().notNull().default(sql`'{}'::text[]`),
    wants: text('wants').$type<ReturnWant>().notNull(),
    /** For an exchange: what they want instead, as the agent understood it. */
    exchangeFor: text('exchange_for'),
    /** For an exchange: the exact option they want, when the agent found it in the catalogue. */
    exchangeVariantId: uuid('exchange_variant_id').references(() => productVariants.id, { onDelete: 'set null' }),
    /**
     * Units of that option held off stock while the item comes back (Wassist's hold), so it can't sell out under
     * them; put back when the exchange order is placed or the return closes. 0 when nothing is held.
     */
    heldQuantity: integer('held_quantity').notNull().default(0),
    /** The agent's reading of the shop's rules: whether this fits, and why. */
    fitsRules: boolean('fits_rules').notNull(),
    judgment: text('judgment').notNull(),
    state: text('state').$type<ReturnState>().notNull().default('asked'),
    /** 'agent' when it accepted under "Decide using my rules", else the teammate. */
    decidedBy: text('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    declineNote: text('decline_note'),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    /** The same return in the online store (Shopify), once made there. */
    externalReturnId: text('external_return_id'),
    /** For an exchange: the new order; the returned items' value counts as paid on it. */
    exchangeOrderId: uuid('exchange_order_id').references(() => orders.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [index('returns_conversation_idx').on(t.conversationId), index('returns_state_idx').on(t.shopId, t.state)],
)

/**
 * A personal access token for outside AI agents (Claude, ChatGPT, Hermes…) to work with one shop over MCP,
 * as the teammate who made it. Only a hash is stored; the token is shown once.
 */
export const apiTokens = pgTable(
  'api_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** "read": look things up. "write": also make confirmed changes, within the teammate's role. */
    scope: text('scope').$type<'read' | 'write'>().notNull().default('read'),
    tokenHash: text('token_hash').notNull(),
    hint: text('hint').notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('api_tokens_hash_uq').on(t.tokenHash)],
)

/** What an AI call was for: the costs page's categories (AI_USAGE_SOURCES in @harbor/shared names them). */
export const aiUsageSourceEnum = pgEnum('ai_usage_source', [
  'chat',
  'follow_up',
  'routine',
  'assistant',
  'job',
  'helpers',
  'search',
  'trends',
] as const satisfies readonly AiUsageSource[])

/**
 * One AI model call: its tokens, its cost estimated from Mastra's price list when the call was made, and what it
 * was for. Recorded from Mastra's usage metrics (see usage.ts in @harbor/ai).
 */
export const aiUsage = pgTable(
  'ai_usage',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    /** The usage observation's id (or a fresh one for direct calls), so a retried export is kept once. */
    usageId: text('usage_id').notNull(),
    source: aiUsageSourceEnum('source').notNull(),
    /** The agent or task that made the call, e.g. "sales-agent" or "search". */
    agent: text('agent').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    cachedTokens: integer('cached_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    /** Seconds of audio, for speech to text billed by duration. */
    audioSeconds: doublePrecision('audio_seconds').notNull().default(0),
    /** US dollars; null when the price list has no price for the model. */
    costUsd: doublePrecision('cost_usd'),
    conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'set null' }),
    /**
     * The chat's channel when the call was made ("test" for the owner's test chats), kept so the cost by channel
     * survives the chat being deleted. Empty for work outside customer chats.
     */
    channel: text('channel').$type<UsageChannel>(),
    routineId: uuid('routine_id').references(() => routines.id, { onDelete: 'set null' }),
    goalId: uuid('goal_id').references(() => goals.id, { onDelete: 'set null' }),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    traceId: text('trace_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('ai_usage_usage_uq').on(t.usageId),
    index('ai_usage_shop_created_idx').on(t.shopId, t.createdAt),
    index('ai_usage_trace_idx').on(t.traceId),
  ],
)

/**
 * What customers talked about, grouped each night by the AI from the day's chats: a short title, how many chats, and
 * a few quotes with names and numbers masked. Today shows the latest night's; each night replaces its own day.
 */
export const customerThemes = pgTable(
  'customer_themes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    day: date('day').notNull(),
    title: text('title').notNull(),
    chats: integer('chats').notNull(),
    /** Customers' own words, masked ("Do you ship to M•••?"), with who said it as an initial. */
    quotes: jsonb('quotes').$type<{ text: string; who: string }[]>().notNull().default([]),
    conversationIds: uuid('conversation_ids').array().notNull().default(sql`'{}'::uuid[]`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('customer_themes_day_idx').on(t.shopId, t.day)],
)

/**
 * A time a customer booked for a service (a product with a duration): who, what, when, and how it stands. Made by
 * the AI in the customer's chat or by a teammate; the reminder goes out the day before.
 */
export const bookings = pgTable(
  'bookings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'set null' }),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    status: text('status').$type<BookingStatus>().notNull().default('booked'),
    note: text('note'),
    /** Who made or last moved it: the AI in a chat, or a teammate. */
    by: text('by').$type<'ai' | 'user'>().notNull(),
    movedAt: timestamp('moved_at', { withTimezone: true }),
    reminderSentAt: timestamp('reminder_sent_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index('bookings_starts_idx').on(t.shopId, t.startsAt)],
)

/**
 * What a customer said about what they bought, in their chat (the AI recorded it when they rated it): stars, their
 * words, and the product and order it's about. Low ones go to Today; the AI quotes real ones, never made-up ones.
 */
export const reviews = pgTable(
  'reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
    orderId: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'set null' }),
    rating: integer('rating').notNull(),
    text: text('text'),
    /** Hidden by the owner: not shown or quoted. */
    hidden: boolean('hidden').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('reviews_product_idx').on(t.productId, t.createdAt),
    index('reviews_created_idx').on(t.shopId, t.createdAt),
  ],
)

/**
 * The shop's own customer fields ("Skin type", "Wedding date"), on top of the built-in ones. The AI fills them from
 * the chat, going by the description; values live in contacts.attributes.fields by field id. With options, only one
 * of them is accepted. Private ones are the team's alone (see `private`).
 */
export const customerFields = pgTable(
  'customer_fields',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    name: text('name').notNull(),
    /** What the AI looks for, e.g. "Their skin type, if they say it". */
    description: text('description'),
    /** The allowed values; empty means any short text. */
    options: text('options').array().notNull().default(sql`'{}'::text[]`),
    /** Only the team sees it: values live in contacts.private_fields, and the AI is never told the field exists. */
    private: boolean('private').notNull().default(false),
    ...timestamps,
  },
  (t) => [uniqueIndex('customer_fields_name_uq').on(t.shopId, t.name)],
)

/**
 * A link sent to a customer, swapped for a short one on the shop's own address so opens can be counted. One per link
 * per message, so an open says who opened what. An order the customer places within days of opening one counts
 * toward that link (see links.ts).
 */
export const trackedLinks = pgTable(
  'tracked_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    /** The short part of the address the customer gets: PUBLIC_URL/l/<code>. */
    code: text('code').notNull(),
    /** Where it goes, exactly as written in the message. */
    url: text('url').notNull(),
    messageId: uuid('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    /** Opens by people; link previews and other bots aren't counted. */
    clicks: integer('clicks').notNull().default(0),
    firstClickAt: timestamp('first_click_at', { withTimezone: true }),
    lastClickAt: timestamp('last_click_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('tracked_links_code_uq').on(t.code),
    uniqueIndex('tracked_links_message_url_uq').on(t.messageId, t.url),
    index('tracked_links_contact_idx').on(t.contactId, t.firstClickAt),
    index('tracked_links_created_idx').on(t.shopId, t.createdAt),
  ],
)

/**
 * A giveaway draw on a post: one commenter picked at random in code (never by the AI) from everyone who commented
 * on it, once each, leaving out the shop and hidden comments. Every draw is kept, so a second draw shows.
 */
export const giveawayDraws = pgTable(
  'giveaway_draws',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    postId: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    /** Only comments with these words entered; null for any comment. */
    mustInclude: text('must_include'),
    /** People in the draw. */
    entries: integer('entries').notNull(),
    winnerCommentId: uuid('winner_comment_id').references(() => socialComments.id, { onDelete: 'set null' }),
    winnerName: text('winner_name'),
    winnerText: text('winner_text'),
    drawnByUserId: text('drawn_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('giveaway_draws_post_idx').on(t.postId, t.createdAt)],
)

/**
 * A sale page (/s/<shop>/sale/<slug>): a title, a few chosen products and, if the owner wants, one of the shop's
 * discount codes, for a broadcast, a post or an ad to point at. Buttons open a chat, like the shop page. Made by the
 * Operations agent on the owner's approval; prices and stock come from the catalogue.
 */
export const salePages = pgTable(
  'sale_pages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    /** Its part of the address: lower case, digits and dashes. */
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    intro: text('intro').notNull().default(''),
    /** In the order shown. */
    productIds: jsonb('product_ids').$type<string[]>().notNull().default([]),
    /** One of the shop's discount codes shown on the page; its orders count as the page's sales. */
    code: text('code'),
    /** After this the page says the sale has ended. */
    endsAt: timestamp('ends_at', { withTimezone: true }),
    opens: integer('opens').notNull().default(0),
    ...timestamps,
  },
  (t) => [uniqueIndex('sale_pages_slug_uq').on(t.shopId, t.slug)],
)

/** Opens of each link on the shop page (link-in-bio), by the link's id in the page settings. */
export const shopPageClicks = pgTable(
  'shop_page_clicks',
  {
    shopId: shopId(),
    linkId: uuid('link_id').notNull(),
    clicks: integer('clicks').notNull().default(0),
    lastClickAt: timestamp('last_click_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.shopId, t.linkId] })],
)

/**
 * Who the shop buys its products from (Prediko's suppliers): how to reach them, how long they take and how they're
 * paid. Restocking goes by them, and the stock agent drafts orders to them for the owner to approve.
 */
export const suppliers = pgTable(
  'suppliers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    name: text('name').notNull(),
    /** A phone, WhatsApp number or email, as the owner writes it. */
    contact: text('contact'),
    /** Days from ordering to the goods arriving. */
    leadDays: integer('lead_days'),
    /** How they are paid, in the owner's words ("50% upfront, rest on delivery"). */
    paymentTerms: text('payment_terms'),
    notes: text('notes'),
    ...timestamps,
  },
  (t) => [uniqueIndex('suppliers_name_uq').on(t.shopId, t.name)],
)

/**
 * An order to a supplier (Prediko's purchase orders): drafted by the stock agent or a teammate, placed once the owner
 * approves it, and received when the goods arrive, which adds them to stock. The message is what to send the
 * supplier; the shop sends it itself.
 */
export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    status: text('status').$type<'draft' | 'ordered' | 'received' | 'cancelled'>().notNull().default('draft'),
    /** What to send the supplier, in the shop's words. */
    message: text('message').notNull().default(''),
    /** Why it was drafted, e.g. what sold lately. */
    reason: text('reason'),
    createdBy: text('created_by').$type<'ai' | 'user'>().notNull(),
    orderedAt: timestamp('ordered_at', { withTimezone: true }),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index('purchase_orders_status_idx').on(t.shopId, t.status, t.createdAt.desc())],
)

/** One line of an order to a supplier: how many of a product option, and how many arrived. */
export const purchaseOrderItems = pgTable(
  'purchase_order_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    purchaseOrderId: uuid('purchase_order_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull(),
    /** Set when it arrives: may be fewer than ordered. */
    received: integer('received'),
  },
  (t) => [index('purchase_order_items_order_idx').on(t.purchaseOrderId)],
)

/**
 * Every change to whether a customer gets broadcasts, kept for good (Delyt's audited opt-out register): who changed
 * it (the customer replying STOP or START, or a teammate), when and how. Only ever added to.
 */
export const consentLog = pgTable(
  'consent_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    optedOut: boolean('opted_out').notNull(),
    by: text('by').$type<'customer' | 'team'>().notNull(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** How, in a few words: "Replied STOP", "Turned off on their profile". */
    how: text('how').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('consent_log_created_idx').on(t.shopId, t.createdAt.desc())],
)

/**
 * A market trends report: what the AI looked into (the brief), what it found on the web with verified quotes and in
 * the shop's own data, and up to five ideas the owner acts on or dismisses. Written by the marketTrends workflow,
 * whose run id is the report's id; `steps` is its live progress.
 */
export const marketReports = pgTable(
  'market_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    question: text('question').notNull(),
    status: text('status').$type<MarketReportStatus>().notNull().default('planning'),
    /** The owner started it by hand: the plan waits for their OK. Routine runs go straight on. */
    askFirst: boolean('ask_first').notNull().default(true),
    brief: jsonb('brief').$type<MarketBrief>(),
    steps: jsonb('steps').$type<MarketStep[]>().notNull().default([]),
    summary: text('summary'),
    findings: jsonb('findings').$type<MarketFinding[]>().notNull().default([]),
    claims: jsonb('claims').$type<MarketClaim[]>().notNull().default([]),
    own: jsonb('own').$type<MarketOwnEvidence[]>().notNull().default([]),
    ideas: jsonb('ideas').$type<MarketIdea[]>().notNull().default([]),
    webNote: text('web_note'),
    error: text('error'),
    startedBy: text('started_by').references(() => users.id, { onDelete: 'set null' }),
    routineId: uuid('routine_id'),
    /** The run's trace: every model call it made is in ai_usage under it, which is what the report cost. */
    traceId: text('trace_id'),
    ...timestamps,
  },
  (t) => [index('market_reports_shop_idx').on(t.shopId, t.createdAt)],
)

/**
 * The last look at a competitor's public catalogue (StoreClaw's competitor watch), so the next look can say what
 * changed: new products, prices, stock. One row per competitor site.
 */
export const competitorSnapshots = pgTable(
  'competitor_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    /** The competitor's site, as its origin ("https://rival.com"). */
    site: text('site').notNull(),
    products: jsonb('products')
      .$type<{ name: string; price: number | null; inStock: boolean; url: string }[]>()
      .notNull(),
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('competitor_snapshots_site_uq').on(t.shopId, t.site)],
)

/**
 * A new price a routine suggests for one product option, from what it found (Palisade's repricing cards): it waits
 * on the Products page until the owner applies or dismisses it, and is never applied on its own. One open
 * suggestion per option; a newer one replaces it.
 */
export const priceSuggestions = pgTable(
  'price_suggestions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }),
    price: numeric('price', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    /** Why, for the owner, with the facts ("Rival.com sells it for 4,100 since Monday"). */
    reason: text('reason').notNull(),
    status: text('status').$type<'open' | 'applied' | 'dismissed'>().notNull().default('open'),
    routineId: uuid('routine_id').references(() => routines.id, { onDelete: 'set null' }),
    decidedByUserId: text('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('price_suggestions_open_uq').on(t.variantId).where(sql`${t.status} = 'open'`)],
)

/**
 * What the shop spent outside its orders (Lifetimely's and EverCFO's expenses): rent, ads, packaging, wages. Typed
 * by a teammate or recorded by the owner's agent from a message or a bill photo; the Money page subtracts them.
 */
export const expenses = pgTable(
  'expenses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    /** The day it was spent, as the owner says it. */
    spentOn: date('spent_on', { mode: 'string' }).notNull(),
    amount: numeric('amount', { precision: 14, scale: 2, mode: 'number' }).notNull(),
    currency: text('currency').notNull(),
    /** What it was for, in the owner's words ("Packaging", "Facebook ads"). */
    category: text('category').notNull(),
    note: text('note'),
    /** Set when this paid a supplier for an order to them: an order can be paid in parts. */
    purchaseOrderId: uuid('purchase_order_id').references(() => purchaseOrders.id, { onDelete: 'set null' }),
    createdBy: text('created_by').$type<'user' | 'ai'>().notNull(),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    index('expenses_spent_idx').on(t.shopId, t.spentOn),
    index('expenses_purchase_order_idx').on(t.purchaseOrderId),
  ],
)

/**
 * One product search by the AI (Manifest's Discovery session): what the customer wanted, the must-haves it searched
 * with, how many products were left at each step (the funnel), what it showed, and what emptied the search when
 * nothing fit. The Product finder's page shows them, with whether an order followed.
 */
export const productSearches = pgTable(
  'product_searches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'set null' }),
    /** The agent that searched (agents.key). */
    agentKey: text('agent_key').notNull().default('sales'),
    query: text('query').notNull(),
    mustHaves: jsonb('must_haves').$type<ProductMustHaves>().notNull().default({}),
    funnel: jsonb('funnel').$type<ProductFunnel>().notNull(),
    shownIds: uuid('shown_ids').array().notNull().default(sql`'{}'::uuid[]`),
    /** When nothing fit: the must-have that emptied it, in plain words. */
    missed: text('missed'),
    /** Why the AI picked each product it showed, by product id, from the cards it sent. */
    reasons: jsonb('reasons').$type<Record<string, string>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('product_searches_created_idx').on(t.shopId, t.createdAt)],
)

/**
 * What a customer asked for that the AI's product search couldn't find (Palisade's missed searches): demand the
 * catalogue doesn't meet yet. Today shows the most asked-for each week.
 */
export const missedSearches = pgTable(
  'missed_searches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    /** What was searched, in lower case. */
    query: text('query').notNull(),
    conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('missed_searches_created_idx').on(t.shopId, t.createdAt)],
)

/**
 * Artifacts: jobs a customer finishes by tapping in the chat (a return, a booking), made from the shop's words as a
 * JSON file of building blocks (`@harbor/shared` artifacts.ts) and run by code, with no AI between taps.
 */
export const artifacts = pgTable(
  'artifacts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    /** Short name used in its JSON ("returns_and_exchanges"); one per shop. */
    key: text('key').notNull(),
    /** The skill it was made from, if any, and that skill's version then. */
    playbookId: uuid('playbook_id').references(() => playbooks.id, { onDelete: 'set null' }),
    skillVersion: integer('skill_version'),
    /** The version customers get, once approved; null before the first approval. */
    definition: jsonb('definition').$type<ArtifactDefinition>(),
    /** A new version waiting for the owner's approval (drafted by the AI or edited by hand). */
    draft: jsonb('draft').$type<ArtifactDefinition>(),
    /** About the draft: the words it was made from (numbered lines), which lines each step came from, and the one
     * question the AI asked when the words left a gap. */
    draftNotes: jsonb('draft_notes').$type<ArtifactDraftNotes>(),
    /** How many times a version was approved; the one in use is this number. */
    version: integer('version').notNull().default(0),
    /** On: the AI may open it in chats. */
    enabled: boolean('enabled').notNull().default(false),
    approvedBy: text('approved_by').references(() => users.id, { onDelete: 'set null' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex('artifacts_shop_key_uq').on(t.shopId, t.key)],
)

/** One customer going through an artifact: the version they got, their answers, and the card as they see it. */
export const artifactRuns = pgTable(
  'artifact_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: shopId(),
    artifactId: uuid('artifact_id')
      .notNull()
      .references(() => artifacts.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    /** The definition it runs, kept as it was when it started, so a new version never changes a run midway. */
    definition: jsonb('definition').$type<ArtifactDefinition>().notNull(),
    conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'cascade' }),
    /** The order it opened for, when it works on one. */
    orderNumber: integer('order_number'),
    /** The products it opened with, when it compares them, each with the AI's line on what it's good for. */
    products: jsonb('products').$type<{ id: string; why?: string }[]>(),
    /** Mastra's workflow run, paused at each step that waits for the customer. */
    workflowRunId: text('workflow_run_id'),
    status: text('status').$type<'open' | 'done' | 'left'>().notNull().default('open'),
    /** The customer's answers by step id (a choice's id, what they typed), and checks' "pass" or "fail". */
    answers: jsonb('answers').$type<Record<string, string>>().notNull().default({}),
    /** The card: every step so far, then the one waiting. */
    steps: jsonb('steps').$type<ArtifactCardStep[]>().notNull().default([]),
    /** The return it booked, if it did. */
    returnId: uuid('return_id').references(() => returns.id, { onDelete: 'set null' }),
    /** Tried by the owner (preview, tests): nothing is booked. */
    test: boolean('test').notNull().default(false),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => [index('artifact_runs_conversation_idx').on(t.conversationId, t.startedAt.desc())],
)
