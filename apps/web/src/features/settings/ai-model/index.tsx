import {
  AI_PROVIDERS,
  type AiProviderId,
  type AiSettings,
  EMBEDDING_PROVIDERS,
  type EmbeddingProviderId,
  VOICE_PROVIDERS,
} from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { ChevronRight, type LucideIcon, Mic, PenLine, Search, Zap } from 'lucide-react'
import { useState } from 'react'
import { ViewTabs } from '@/components/data/view-tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import {
  aiSettingsQuery,
  saveAiChecks,
  saveAiEmbedding,
  saveAiModel,
  saveAiVoice,
  testAiChecks,
  testAiEmbedding,
  testAiModel,
  testAiVoice,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { AiUsage } from '../ai-usage'
import { ContentSection, SettingsBox } from '../components/content-section'
import { ModelDialog, type ModelSlot, type SlotChoice } from './model-dialog'

const route = getRouteApi('/_authenticated/settings/ai-model')

/** The AI model, and for owners and admins a Usage tab with what it costs. */
export function SettingsAiModel() {
  const { data } = useQuery(aiSettingsQuery)
  const canManage = useAbility().can('update', 'Workspace')
  const navigate = route.useNavigate()
  const search = route.useSearch()
  const tab = canManage ? (search.tab ?? 'model') : 'model'
  return (
    <ContentSection
      title="AI model"
      desc={
        tab === 'usage'
          ? 'What the AI costs this shop, estimated from each model’s price or the price you set. Your AI provider’s bill is the final word.'
          : 'The models the AI uses, with your own keys. You pay each provider directly.'
      }
    >
      {canManage && (
        <ViewTabs
          label="AI model"
          className="self-start"
          tabs={[
            { value: 'model', label: 'Model' },
            { value: 'usage', label: 'Usage' },
          ]}
          value={tab}
          onChange={(next) => void navigate({ search: next === 'usage' ? { tab: next } : {}, replace: true })}
        />
      )}
      {tab === 'usage' ? <AiUsage /> : data ? <ModelList settings={data} /> : <Skeleton className="h-44 rounded-xl" />}
    </ContentSection>
  )
}

const labelOf = (providers: readonly { id: string; label: string }[], id: string | null) =>
  providers.find((p) => p.id === id)?.label ?? id ?? ''
const keyOf = (c: SlotChoice) => (c.apiKey ? { apiKey: c.apiKey } : {})
const voiceProviders = VOICE_PROVIDERS.map((p) => ({ ...p, models: [p.model] }))
const checksProviders = [
  { id: 'typesafe', label: 'TypeSafe (Jev)', models: ['jev-latest'], keyUrl: 'https://console.typesafe.ai/keys' },
]

type Row = { slot: ModelSlot; icon: LucideIcon; use: string; value: string; missing?: boolean }

/** The three models the AI uses, each named by its job, edited in a dialog. */
function ModelList({ settings: s }: { settings: AiSettings }) {
  const canEdit = useAbility().can('update', 'Workspace')
  const [editing, setEditing] = useState<ModelSlot | null>(null)
  // Search and voice notes reuse the writing model key when they use the same provider.
  const repliesKey = s.apiKeyHint ? s.provider : null

  const rows: Row[] = [
    {
      icon: PenLine,
      use: 'Writes replies, chat summaries and drafts; runs routines',
      value: s.modelReady ? `${labelOf(AI_PROVIDERS, s.provider)} · ${s.model}` : 'Not set up, so the AI can’t answer',
      missing: !s.modelReady,
      slot: {
        title: 'Writing',
        description: 'Writes everything customers and your team read. It costs the most, so pick by quality and price.',
        providers: AI_PROVIDERS,
        saved: { provider: s.provider, model: s.model, baseUrl: s.baseUrl, keyHint: s.apiKeyHint },
        sharedKeyProvider: null,
        canTurnOff: false,
        test: (c) =>
          testAiModel({ provider: c.provider as AiProviderId, model: c.model, baseUrl: c.baseUrl, ...keyOf(c) }),
        save: (c) =>
          saveAiModel({
            provider: (c?.provider ?? null) as AiProviderId | null,
            model: c?.model ?? null,
            baseUrl: c?.baseUrl ?? null,
            ...(c ? keyOf(c) : {}),
          }),
      },
    },
    {
      icon: Zap,
      use: 'Decides what needs a reply, a person, a label or a memory update',
      value: s.checksKeyHint ? 'On' : 'Off',
      slot: {
        title: 'Decisions',
        description: 'Optional. Very cheap; without it, AI costs more.',
        providers: checksProviders,
        fixedModel: true,
        saved: {
          provider: s.checksKeyHint ? 'typesafe' : null,
          model: null,
          baseUrl: null,
          keyHint: s.checksKeyHint,
        },
        sharedKeyProvider: null,
        canTurnOff: true,
        test: (c) => testAiChecks({ provider: 'typesafe', ...keyOf(c) }),
        save: (c) => saveAiChecks({ provider: c ? 'typesafe' : null, ...(c ? keyOf(c) : {}) }),
      },
    },
    {
      icon: Search,
      use: 'Finds past chats and knowledge by meaning',
      value: s.embeddingProvider
        ? `${labelOf(EMBEDDING_PROVIDERS, s.embeddingProvider)} · ${s.embeddingModel}`
        : 'Off, so search matches exact words only',
      slot: {
        title: 'Search',
        description: 'A small, low-cost model. Changing it indexes chats and knowledge again in the background.',
        providers: EMBEDDING_PROVIDERS,
        saved: {
          provider: s.embeddingProvider,
          model: s.embeddingModel,
          baseUrl: s.embeddingBaseUrl,
          keyHint: s.embeddingKeyHint,
        },
        sharedKeyProvider: repliesKey,
        canTurnOff: true,
        test: (c) =>
          testAiEmbedding({
            provider: c.provider as EmbeddingProviderId,
            model: c.model,
            baseUrl: c.baseUrl,
            ...keyOf(c),
          }),
        save: (c) =>
          saveAiEmbedding({
            provider: (c?.provider ?? null) as EmbeddingProviderId | null,
            model: c?.model ?? null,
            baseUrl: c?.baseUrl ?? null,
            ...(c ? keyOf(c) : {}),
          }),
      },
    },
    {
      icon: Mic,
      use: 'Turns customers’ voice messages into text',
      value: s.voiceProvider ? labelOf(VOICE_PROVIDERS, s.voiceProvider) : 'Off',
      slot: {
        title: 'Voice notes',
        description: 'Understands Nepali, Hindi and English.',
        providers: voiceProviders,
        fixedModel: true,
        saved: { provider: s.voiceProvider, model: s.voiceModel, baseUrl: null, keyHint: s.voiceKeyHint },
        sharedKeyProvider: repliesKey,
        canTurnOff: true,
        test: (c) => testAiVoice({ provider: c.provider as 'openai' | 'groq', model: c.model, ...keyOf(c) }),
        save: (c) =>
          saveAiVoice({
            provider: (c?.provider ?? null) as 'openai' | 'groq' | null,
            model: c?.model ?? null,
            ...(c ? keyOf(c) : {}),
          }),
      },
    },
  ]

  return (
    <>
      <SettingsBox>
        {rows.map(({ slot, icon: Icon, use, value, missing }, i) => {
          const content = (
            <>
              <Icon className="size-4 shrink-0 text-muted-foreground" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium text-foreground">{slot.title}</span>
                <span className="truncate text-muted-foreground">{use}</span>
                {/* On a phone the model goes on its own line instead of beside. */}
                <span className={cn('truncate sm:hidden', missing ? 'text-warning-foreground' : 'text-foreground')}>
                  {value}
                </span>
              </span>
              <span
                className={cn(
                  'hidden max-w-[45%] truncate text-end sm:block',
                  missing ? 'font-medium text-warning-foreground' : 'text-foreground',
                )}
              >
                {value}
              </span>
              {canEdit && <ChevronRight className="size-4 shrink-0 text-muted-foreground" />}
            </>
          )
          const row = cn('flex w-full items-center gap-3 px-4 py-3 text-start', i > 0 && 'border-t')
          return canEdit ? (
            <button
              key={slot.title}
              type="button"
              onClick={() => setEditing(slot)}
              className={cn(
                row,
                'transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none',
              )}
            >
              {content}
            </button>
          ) : (
            <div key={slot.title} className={row}>
              {content}
            </div>
          )
        })}
      </SettingsBox>
      <ModelDialog slot={editing} onClose={() => setEditing(null)} />
    </>
  )
}
