import {
  AI_PROVIDERS,
  type AiProviderId,
  type AiSettings,
  EMBEDDING_PROVIDERS,
  type EmbeddingProviderId,
  isGatewayJev,
  jevOn,
  PHOTO_PROVIDERS,
  type PhotoProviderId,
  VOICE_PROVIDERS,
  type VoiceProviderId,
} from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, ImageIcon, KeyRound, type LucideIcon, Mic, PenLine, Search, Zap } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useAbility } from '@/hooks/use-ability'
import {
  aiSettingsQuery,
  forgetAiKey,
  saveAiChecks,
  saveAiDecisions,
  saveAiEmbedding,
  saveAiModel,
  saveAiPhotos,
  saveAiVoice,
  testAiChecks,
  testAiDecisions,
  testAiEmbedding,
  testAiModel,
  testAiPhotos,
  testAiVoice,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { SettingsBox } from '../components/content-section'
import { ModelDialog, type ModelSlot, type SlotChoice } from './model-dialog'

const labelOf = (providers: readonly { id: string; label: string }[], id: string | null) =>
  providers.find((p) => p.id === id)?.label ?? id ?? ''
const keyOf = (c: SlotChoice) => (c.apiKey ? { apiKey: c.apiKey } : {})
const checksProviders = [
  {
    id: 'typesafe',
    label: 'TypeSafe (Jev)',
    models: ['jev-latest'],
    keyUrl: 'https://console.typesafe.ai/keys',
  } as const,
]

export type Job = 'writing' | 'photos' | 'decisions' | 'search' | 'voice'
type Row = { job: Job; slot: ModelSlot; icon: LucideIcon; use: string; value: string; missing?: boolean }

/** The models the AI uses, each named by its job, edited in a dialog. `jobs` limits which rows show. */
export function ModelList({
  settings: s,
  jobs,
  onDraft,
}: {
  settings: AiSettings
  jobs?: Job[]
  /** Edits go to the page's draft instead of being saved: given a job's choice, returns the draft settings. */
  onDraft?: (job: Job, choice: SlotChoice | null) => AiSettings
}) {
  const canEdit = useAbility().can('update', 'Workspace')
  const [editing, setEditing] = useState<ModelSlot | null>(null)
  // Search, voice notes and photos reuse a saved key when they use the same provider.
  const repliesKey = s.apiKeyHint ? s.provider : null
  const searchKey = s.embeddingKeyHint ? s.embeddingProvider : null
  // Keys kept from before, by provider: picking that provider again needs no new paste.
  const kept = s.savedKeys.map((k) => ({ provider: k.provider, from: 'saved' }))
  const photoShared = [
    ...(repliesKey ? [{ provider: repliesKey, from: 'writing model' }] : []),
    ...(searchKey ? [{ provider: searchKey, from: 'search' }] : []),
    ...kept,
  ]

  const rows: Row[] = [
    {
      job: 'writing',
      icon: PenLine,
      use: 'Writes replies, chat summaries and drafts; runs routines',
      value: s.modelReady ? `${labelOf(AI_PROVIDERS, s.provider)} · ${s.model}` : 'Not set up, so the AI can’t answer',
      missing: !s.modelReady,
      slot: {
        title: 'Writing',
        description: 'Writes everything customers and your team read. It costs the most, so pick by quality and price.',
        providers: AI_PROVIDERS,
        saved: { provider: s.provider, model: s.model, baseUrl: s.baseUrl, keyHint: s.apiKeyHint },
        secret: 'ai.writing',
        sharedKeys: kept,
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
      job: 'photos',
      icon: ImageIcon,
      use: 'Reads product photos and payment screenshots',
      value: s.photoReady
        ? `${labelOf(PHOTO_PROVIDERS, s.photoProvider)} · ${s.photoModel}`
        : 'Not set up, so photos aren’t read',
      missing: !s.photoReady,
      slot: {
        title: 'Photos',
        description: 'Required. Already have an OpenAI or Gemini key? Pick it and nothing new is needed.',
        providers: PHOTO_PROVIDERS,
        saved: { provider: s.photoProvider, model: s.photoModel, baseUrl: null, keyHint: s.photoKeyHint },
        secret: 'ai.photos',
        sharedKeys: photoShared,
        canTurnOff: false,
        test: (c) => testAiPhotos({ provider: c.provider as PhotoProviderId, model: c.model, ...keyOf(c) }),
        save: (c) =>
          saveAiPhotos({
            provider: (c?.provider ?? null) as PhotoProviderId | null,
            model: c?.model ?? null,
            ...(c ? keyOf(c) : {}),
          }),
      },
    },
    {
      job: 'decisions',
      icon: Zap,
      use: 'Decides what needs a reply, a person, a label or a memory update',
      value: s.decisionsModel
        ? isGatewayJev(s.provider, s.decisionsModel)
          ? `Jev · on your ${labelOf(AI_PROVIDERS, s.provider)} key`
          : `${labelOf(AI_PROVIDERS, s.provider)} · ${s.decisionsModel}`
        : s.checksKeyHint
          ? 'Jev by TypeSafe'
          : s.modelReady
            ? `${s.model} · writing model`
            : 'Set up Writing first',
      slot: {
        title: 'Decisions',
        description:
          'Runs on every message. Jev is fastest and cheapest; a small model on your writing key also works.',
        providers: [
          { ...checksProviders[0], label: 'Jev by TypeSafe (recommended)', fixed: true },
          ...(s.provider && s.provider !== 'custom'
            ? [
                {
                  id: s.provider,
                  label: `${labelOf(AI_PROVIDERS, s.provider)} (your writing key)`,
                  // A gateway serves Jev itself on the same key, so it leads that list.
                  models: [
                    ...(jevOn(s.provider) ? [jevOn(s.provider) as string] : []),
                    ...(AI_PROVIDERS.find((p) => p.id === s.provider)?.models ?? []),
                  ],
                  keyUrl: null,
                },
              ]
            : []),
        ],
        saved: s.decisionsModel
          ? { provider: s.provider, model: s.decisionsModel, baseUrl: null, keyHint: null }
          : s.checksKeyHint
            ? { provider: 'typesafe', model: null, baseUrl: null, keyHint: s.checksKeyHint }
            : { provider: s.provider, model: s.model, baseUrl: null, keyHint: null },
        secret: 'ai.decisions',
        sharedKeys: repliesKey ? [{ provider: repliesKey, from: 'writing model' }] : [],
        canTurnOff: false,
        test: (c) =>
          c.provider === 'typesafe'
            ? testAiChecks({ provider: 'typesafe', ...keyOf(c) })
            : testAiDecisions({ model: c.model }),
        save: async (c) => {
          if (c?.provider === 'typesafe') {
            await saveAiChecks({ provider: 'typesafe', ...keyOf(c) })
            return saveAiDecisions({ model: null })
          }
          return saveAiDecisions({ model: c?.model ?? null })
        },
      },
    },
    {
      job: 'search',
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
        secret: 'ai.search',
        sharedKeys: [...(repliesKey ? [{ provider: repliesKey, from: 'writing model' }] : []), ...kept],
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
      job: 'voice',
      icon: Mic,
      use: 'Turns customers’ voice messages into text',
      value: s.voiceProvider ? `${labelOf(VOICE_PROVIDERS, s.voiceProvider)} · ${s.voiceModel}` : 'Off',
      slot: {
        title: 'Voice notes',
        description: 'Understands Nepali, Hindi and English.',
        providers: VOICE_PROVIDERS,
        saved: { provider: s.voiceProvider, model: s.voiceModel, baseUrl: null, keyHint: s.voiceKeyHint },
        secret: 'ai.voice',
        sharedKeys: [...(repliesKey ? [{ provider: repliesKey, from: 'writing model' }] : []), ...kept],
        canTurnOff: true,
        test: (c) => testAiVoice({ provider: c.provider as VoiceProviderId, model: c.model, ...keyOf(c) }),
        save: (c) =>
          saveAiVoice({
            provider: (c?.provider ?? null) as VoiceProviderId | null,
            model: c?.model ?? null,
            ...(c ? keyOf(c) : {}),
          }),
      },
    },
  ]

  const listed = jobs ? rows.filter((row) => jobs.includes(row.job)) : rows
  // In a draft, each dialog's Save hands its choice to the page; the key and model are still checked first.
  const shown = onDraft
    ? listed.map((row) => ({
        ...row,
        slot: {
          ...row.slot,
          local: true,
          save: async (c: SlotChoice | null) => onDraft(row.job, c),
          // Decisions on the draft's writing provider: checked as that provider's model, not the live writing key.
          ...(row.job === 'decisions' && {
            test: (c: SlotChoice) =>
              c.provider === 'typesafe'
                ? testAiChecks({ provider: 'typesafe', ...keyOf(c) })
                : testAiModel({ provider: c.provider as AiProviderId, model: c.model, baseUrl: null }),
          }),
        },
      }))
    : listed

  return (
    <>
      <SettingsBox>
        {shown.map(({ slot, icon: Icon, use, value, missing }, i) => {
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

const ALL_PROVIDERS = [...AI_PROVIDERS, ...PHOTO_PROVIDERS, ...EMBEDDING_PROVIDERS, ...VOICE_PROVIDERS]

/** Keys kept from providers no model uses now, for switching back without a new paste. Hidden when none. */
export function SavedKeys({ settings: s, canEdit }: { settings: AiSettings; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const forget = useMutation({
    mutationFn: forgetAiKey,
    onSuccess: (next) => queryClient.setQueryData(aiSettingsQuery.queryKey, next),
    onError: (err) => toast.error(err.message),
  })
  // Keys in use already show with their model, so only the spare ones are listed.
  const inUse = new Set<string | null>([s.provider, s.photoProvider, s.voiceProvider, s.embeddingProvider])
  const spare = s.savedKeys.filter((k) => !inUse.has(k.provider))
  if (spare.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-medium text-foreground">Saved keys</h3>
      <SettingsBox>
        {spare.map((k, i) => (
          <div key={k.provider} className={cn('flex items-center gap-3 px-4 py-2.5 text-sm', i > 0 && 'border-t')}>
            <KeyRound className="size-4 shrink-0 text-muted-foreground" />
            <span className="flex-1 truncate text-foreground">{labelOf(ALL_PROVIDERS, k.provider)}</span>
            <span className="font-mono text-xs text-muted-foreground">••••{k.hint}</span>
            {canEdit && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs text-muted-foreground"
                disabled={forget.isPending}
                onClick={() => forget.mutate(k.provider)}
              >
                Remove
              </Button>
            )}
          </div>
        ))}
      </SettingsBox>
    </div>
  )
}
