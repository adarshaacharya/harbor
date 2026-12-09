import {
  AI_PROVIDERS,
  AI_QUICK_SETUPS,
  type AiQuickSetupId,
  type AiRouting,
  type AiSettings,
  type AiThinking,
  EMBEDDING_PROVIDERS,
  isGatewayJev,
  jevOn,
  PHOTO_PROVIDERS,
  VOICE_PROVIDERS,
} from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ExternalLink, KeyRound, Minus, Zap } from 'lucide-react'
import { Fragment, useState } from 'react'
import { toast } from 'sonner'
import { SecretValue } from '@/components/secret-value'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { PasswordInput } from '@/components/ui/password-input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import {
  aiQuickSetup,
  aiSettingsQuery,
  onboardingQuery,
  saveAiChecks,
  saveAiDecisions,
  testAiChecks,
  testAiDecisions,
  updateAiSettings,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { FooterContext, useFooterForm } from './footer-form'
import { canSetThinking, RoutingPick, ThinkingPick } from './routing'

const BADGES: Partial<Record<AiQuickSetupId, string>> = { openrouter: 'Easiest', vercel: 'No extra fee' }

/**
 * Which one-key service runs every job, when one does: writing, photos and search all on that service's single
 * saved key, with no separate keys. Null means the jobs are set up one by one.
 */
export function oneKeyService(s: AiSettings) {
  const preset = AI_QUICK_SETUPS.find((p) => p.id === s.provider)
  if (!preset || !GATEWAYS.includes(preset.id) || !s.apiKeyHint) return null
  const photos = s.photoProvider === preset.id && !s.photoKeyHint
  const search = s.embeddingProvider === preset.id && !s.embeddingKeyHint
  return photos && search ? preset : null
}

/** What each job runs on now, for the "connected" summary. */
export function jobsOf(s: AiSettings) {
  return [
    { job: 'Writing replies', model: s.modelReady ? s.model : null },
    { job: 'Reading photos', model: s.photoReady ? s.photoModel : null },
    { job: 'Search', model: s.embeddingProvider ? s.embeddingModel : null },
    { job: 'Voice notes', model: s.voiceProvider ? s.voiceModel : null },
  ]
}

/** Each job with a tick, or a dash and where to set it up later. */
export function JobList({ settings }: { settings: AiSettings }) {
  return (
    <div className="overflow-hidden rounded-xl border">
      {jobsOf(settings).map(({ job, model }) => (
        <div key={job} className="flex items-center gap-3 border-b px-4 py-3 last:border-b-0">
          <span
            className={cn(
              'flex size-5 shrink-0 items-center justify-center rounded-full',
              model ? 'bg-success/15 text-success-foreground' : 'bg-muted text-muted-foreground',
            )}
          >
            {model ? <Check className="size-3" strokeWidth={3} /> : <Minus className="size-3" />}
          </span>
          <span className="flex-1 font-medium">{job}</span>
          <span className="truncate text-sm text-muted-foreground">{model ?? 'Later, in Settings'}</span>
        </div>
      ))}
    </div>
  )
}

/** Gateways: one key reaches every company's models, so each job can use a different one. */
const GATEWAYS: AiQuickSetupId[] = ['openrouter', 'vercel']
const GROUPS: { title: string; ids: AiQuickSetupId[] }[] = [{ title: 'One key, any model', ids: GATEWAYS }]

const JOBS = [
  { job: 'writing', label: 'Writing', providers: AI_PROVIDERS },
  { job: 'photos', label: 'Photos', providers: PHOTO_PROVIDERS },
  { job: 'search', label: 'Search', providers: EMBEDDING_PROVIDERS },
  { job: 'voice', label: 'Voice notes', providers: VOICE_PROVIDERS },
] as const
type Models = Record<(typeof JOBS)[number]['job'], string> & {
  /** Null runs decisions on Jev with its own TypeSafe key (or the writing model without one). */
  decisions: string | null
}

const presetModels = (id: AiQuickSetupId): Models => {
  const p = AI_QUICK_SETUPS.find((q) => q.id === id)
  return {
    writing: p?.writing ?? '',
    photos: p?.photos ?? '',
    search: p?.search ?? '',
    voice: p?.voice ?? '',
    decisions: p?.decisions ?? null,
  }
}

const JEV = '__jev__'

/** Jobs with no model picked are left to the service's suggestion. */
const filled = (m: Models) => Object.fromEntries(Object.entries(m).filter(([, v]) => v !== '')) as Partial<Models>

/**
 * The choices for what runs decisions on a provider's key. On a gateway (OpenRouter, Vercel), Jev itself runs on the
 * same key; elsewhere Jev needs its own TypeSafe key. Then the provider's chat models, the writing model marked.
 */
function decisionOptions(provider: string, writing: string | null, picked: string | null) {
  const onKey = jevOn(provider)
  const jev = onKey ?? JEV
  const suggested = [...((AI_PROVIDERS.find((p) => p.id === provider)?.models ?? []) as readonly string[])]
  const models = [...new Set([writing, picked, ...suggested])].filter(
    (m): m is string => Boolean(m) && !isGatewayJev(provider, m ?? null),
  )
  return {
    jev,
    items: [
      { value: jev, label: onKey ? 'Jev · recommended' : 'Jev by TypeSafe · recommended' },
      ...models.map((m) => ({ value: m, label: m === writing ? `${m} · writing model` : m })),
    ],
  }
}

const decisionsLabel = (m: string | null) => (m && /typesafe(-ai)?\/jev/.test(m) ? 'Jev' : (m ?? 'Jev'))
/** Gateways take any model they list, so their pickers also accept a typed name. */
const isGateway = (id: string) => id === 'openrouter' || id === 'vercel'

/** One job's model: the service's suggestions, plus "Other model…" on a gateway. */
function ModelPick({
  id,
  service,
  job,
  items,
  value,
  onChange,
  disabled,
}: {
  id: string
  service: AiQuickSetupId
  /** The job whose suggested models are listed, or `items` with their own labels (Decisions). */
  job?: (typeof JOBS)[number]
  items?: { value: string; label: string }[]
  value: string
  onChange: (model: string) => void
  disabled?: boolean
}) {
  const suggested = [...((job?.providers.find((p) => p.id === service)?.models ?? []) as readonly string[])]
  const listed = items ?? suggested.map((m) => ({ value: m, label: m }))
  const options = !value || listed.some((o) => o.value === value) ? listed : [{ value, label: value }, ...listed]
  const [typing, setTyping] = useState(false)
  if (typing) {
    return (
      <Input
        id={id}
        autoFocus
        defaultValue={value}
        placeholder="e.g. anthropic/claude-haiku-4.5"
        disabled={disabled}
        onBlur={(e) => {
          if (e.target.value.trim()) onChange(e.target.value.trim())
          setTyping(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            e.currentTarget.blur()
          }
        }}
      />
    )
  }
  return (
    <Select value={value} onValueChange={(v) => (v === OTHER ? setTyping(true) : onChange(v))} disabled={disabled}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
        {isGateway(service) && <SelectItem value={OTHER}>Other model…</SelectItem>}
      </SelectContent>
    </Select>
  )
}
const OTHER = '__other__'

/**
 * Pick a service and paste its key: it's checked with a real reply and a test photo, then runs writing, photos,
 * search and (where the service can) voice notes. Each job's model can be changed before connecting. Used by
 * setup and by Settings → Models, keys & usage.
 */
export function OneKeyConnect({
  initial = 'openrouter',
  onConnected,
  extra,
}: {
  initial?: AiQuickSetupId
  onConnected?: (settings: AiSettings) => void
  /** More choices after the services, such as setup's "Another provider". */
  extra?: { id: string; label: string; note: string; content: React.ReactNode }
}) {
  const queryClient = useQueryClient()
  const savedKeys = useQuery(aiSettingsQuery).data?.savedKeys ?? []
  const [choice, setChoice] = useState<string>(initial)
  const [apiKey, setApiKey] = useState('')
  const [models, setModels] = useState<Models>(() => presetModels(initial))
  const [picking, setPicking] = useState(false)
  const preset = AI_QUICK_SETUPS.find((p) => p.id === choice)
  const submit = () => {
    if (!preset || !ready) return
    connect.mutate({ provider: preset.id, ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}), models: filled(models) })
  }
  const connect = useMutation({
    mutationFn: aiQuickSetup,
    onSuccess: async (result) => {
      if (!result.ok) return
      queryClient.setQueryData(aiSettingsQuery.queryKey, result.settings)
      await queryClient.invalidateQueries({ queryKey: onboardingQuery.queryKey })
      setApiKey('')
      onConnected?.(result.settings)
    },
  })
  const failed = connect.data && !connect.data.ok ? connect.data.error : connect.error?.message
  // A key saved for this service before connects without a new paste; a pasted one replaces it.
  const saved = savedKeys.find((k) => k.provider === choice)
  const ready = apiKey.trim().length >= 8 || (Boolean(saved) && !apiKey.trim())
  // On the settings page the footer connects; in setup and the key dialog, the button here does.
  const inFooter = useFooterForm({
    dirty: Boolean(preset) && ready,
    busy: connect.isPending,
    save: submit,
    discard: () => {
      setApiKey('')
      setChoice(initial)
      setModels(presetModels(initial))
      connect.reset()
    },
  })

  const option = (p: { id: string; label: string; note: string }) => (
    <label
      key={p.id}
      htmlFor={`one-key-${p.id}`}
      className="flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 transition-colors hover:bg-accent/60 has-[[data-state=checked]]:border-primary/60 has-[[data-state=checked]]:bg-primary/[0.04]"
    >
      <RadioGroupItem id={`one-key-${p.id}`} value={p.id} className="mt-0.5" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2 font-medium">
          {p.label}
          {BADGES[p.id as AiQuickSetupId] && <Badge variant="secondary">{BADGES[p.id as AiQuickSetupId]}</Badge>}
        </span>
        <span className="text-sm text-muted-foreground">{p.note}</span>
      </span>
    </label>
  )

  return (
    <div className="flex flex-col gap-5">
      <RadioGroup
        value={choice}
        onValueChange={(v) => {
          setChoice(v)
          if (AI_QUICK_SETUPS.some((p) => p.id === v)) setModels(presetModels(v as AiQuickSetupId))
          connect.reset()
        }}
        className="gap-5"
        aria-label="AI service"
      >
        {GROUPS.map((group, i) => (
          <div key={group.title} className="flex flex-col gap-2">
            <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{group.title}</span>
            {group.ids.map((id) => {
              const p = AI_QUICK_SETUPS.find((q) => q.id === id)
              return p ? option(p) : null
            })}
            {i === GROUPS.length - 1 && extra && option(extra)}
          </div>
        ))}
      </RadioGroup>

      {preset && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <div className="flex flex-col gap-2 rounded-lg bg-muted/50 px-4 py-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium">Models</span>
              <button
                type="button"
                onClick={() => setPicking((v) => !v)}
                className="text-primary underline-offset-4 hover:underline"
              >
                {picking ? 'Done' : 'Change'}
              </button>
            </div>
            {picking ? (
              <div className="grid gap-3 sm:grid-cols-[6rem_1fr] sm:items-center">
                {JOBS.map((job) => (
                  <Fragment key={job.job}>
                    <label htmlFor={`pick-${job.job}`} className="text-muted-foreground">
                      {job.label}
                    </label>
                    <ModelPick
                      id={`pick-${job.job}`}
                      service={preset.id}
                      job={job}
                      value={models[job.job]}
                      onChange={(m) => setModels((prev) => ({ ...prev, [job.job]: m }))}
                    />
                  </Fragment>
                ))}
                <label htmlFor="pick-decisions" className="text-muted-foreground">
                  Decisions
                </label>
                <Select
                  value={models.decisions ?? JEV}
                  onValueChange={(v) => setModels((prev) => ({ ...prev, decisions: v === JEV ? null : v }))}
                >
                  <SelectTrigger id="pick-decisions" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {decisionOptions(preset.id, models.writing, models.decisions).items.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <span className="text-muted-foreground">
                {[
                  ...JOBS.map((job) => `${job.label}: ${models[job.job]}`),
                  `Decisions: ${decisionsLabel(models.decisions)}`,
                ].join(' · ')}
              </span>
            )}
          </div>
          <Field>
            <div className="flex items-center justify-between gap-3">
              <FieldLabel htmlFor="one-key">{preset.label} key</FieldLabel>
              <a
                href={preset.keyUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline"
              >
                Get a key
                <ExternalLink className="size-3.5" />
              </a>
            </div>
            <div className="flex gap-2">
              <PasswordInput
                id="one-key"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder={saved ? `Uses your saved key ••••${saved.hint}` : 'Paste your key'}
                aria-invalid={Boolean(failed)}
                className="flex-1"
              />
              {!inFooter && (
                <Button type="submit" disabled={!ready || connect.isPending}>
                  {connect.isPending ? <Spinner data-icon="inline-start" /> : <KeyRound data-icon="inline-start" />}
                  {connect.isPending ? 'Checking…' : 'Connect'}
                </Button>
              )}
            </div>
          </Field>
          {failed && (
            <Alert variant="destructive">
              <AlertDescription>{failed}</AlertDescription>
            </Alert>
          )}
        </form>
      )}

      {extra && choice === extra.id && extra.content}
    </div>
  )
}

/**
 * Settings, once on one key: the service and key, and each job's model and the speed, saved together by the page's
 * footer. Changing the key keeps its own dialog.
 */
export function OneKeyPanel({
  settings,
  service,
  canEdit,
}: {
  settings: AiSettings
  service: (typeof AI_QUICK_SETUPS)[number]
  canEdit: boolean
}) {
  const queryClient = useQueryClient()
  const [changingKey, setChangingKey] = useState(false)
  const saved: Models & { routing: AiRouting; thinking: AiThinking } = {
    writing: settings.model ?? '',
    photos: settings.photoModel ?? '',
    search: settings.embeddingModel ?? '',
    voice: settings.voiceProvider === service.id ? (settings.voiceModel ?? '') : '',
    decisions: settings.decisionsModel,
    routing: settings.routing,
    thinking: settings.thinking,
  }
  const [draft, setDraft] = useState(saved)
  // A save elsewhere (a new key, another tab) shows here as the new starting point.
  const savedKey = JSON.stringify(saved)
  const [seen, setSeen] = useState(savedKey)
  if (seen !== savedKey) {
    setSeen(savedKey)
    setDraft(saved)
  }
  const { routing, thinking, ...models } = draft
  const modelsChanged = (Object.keys(models) as (keyof Models)[]).some((k) => models[k] !== saved[k])
  const tuning = {
    ...(routing !== saved.routing && { routing }),
    ...(thinking !== saved.thinking && { thinking }),
  }
  const changed = modelsChanged || Object.keys(tuning).length > 0
  const save = useMutation({
    mutationFn: async () => {
      let next: AiSettings | undefined
      let warning: string | undefined
      if (modelsChanged) {
        const result = await aiQuickSetup({ provider: service.id, models: filled(models) })
        if (!result.ok) throw new Error(result.error)
        next = result.settings
        warning = result.warning
      }
      if (Object.keys(tuning).length) next = await updateAiSettings(tuning)
      return { next, warning }
    },
    onSuccess: ({ next, warning }) => {
      if (next) queryClient.setQueryData(aiSettingsQuery.queryKey, next)
      if (warning) toast.warning(warning)
      else toast.success('Saved')
    },
    onError: (err) => toast.error(err.message),
  })
  const editable = canEdit && !save.isPending
  useFooterForm({ dirty: changed, busy: save.isPending, save: () => save.mutate(), discard: () => setDraft(saved) })

  return (
    <div className="overflow-hidden rounded-xl border">
      <div className="flex items-center gap-3 border-b px-4 py-3.5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <KeyRound className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-medium">{service.label}</span>
          <span className="truncate text-sm text-muted-foreground">One key for every job</span>
        </span>
        {canEdit && (
          <Button type="button" variant="outline" size="sm" onClick={() => setChangingKey(true)}>
            Change
          </Button>
        )}
      </div>
      <div className="grid gap-x-4 gap-y-3 px-4 py-4 sm:grid-cols-[7rem_1fr] sm:items-center">
        <span className="text-sm font-medium">Key</span>
        <SecretValue secret={{ name: 'ai.writing' }} hint={settings.apiKeyHint} label="AI key" />
        {JOBS.map((job) => (
          <Fragment key={job.job}>
            <label htmlFor={`job-${job.job}`} className="text-sm font-medium">
              {job.label}
            </label>
            <ModelPick
              id={`job-${job.job}`}
              service={service.id}
              job={job}
              value={draft[job.job]}
              disabled={!editable}
              onChange={(m) => setDraft((d) => ({ ...d, [job.job]: m }))}
            />
          </Fragment>
        ))}
        <label htmlFor="job-decisions" className="text-sm font-medium">
          Decisions
        </label>
        <ModelPick
          id="job-decisions"
          service={service.id}
          items={decisionOptions(service.id, draft.writing, draft.decisions).items}
          value={draft.decisions ?? decisionOptions(service.id, draft.writing, null).jev}
          disabled={!editable}
          onChange={(m) => setDraft((d) => ({ ...d, decisions: m }))}
        />
        {service.id === 'openrouter' && (
          <>
            <label htmlFor="job-speed" className="text-sm font-medium">
              Speed
            </label>
            <RoutingPick
              id="job-speed"
              value={draft.routing}
              disabled={!editable}
              onChange={(r) => setDraft((d) => ({ ...d, routing: r }))}
            />
          </>
        )}
        <label htmlFor="job-thinking" className="text-sm font-medium">
          Thinking
        </label>
        <ThinkingPick
          id="job-thinking"
          value={draft.thinking}
          disabled={!editable}
          supported={canSetThinking(service.id)}
          onChange={(t) => setDraft((d) => ({ ...d, thinking: t }))}
        />
      </div>
      <Dialog open={changingKey} onOpenChange={setChangingKey}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Change your key</DialogTitle>
            <DialogDescription>Writing, photos and search run on this key.</DialogDescription>
          </DialogHeader>
          <FooterContext.Provider value={null}>
            <OneKeyConnect initial={service.id} onConnected={() => setChangingKey(false)} />
          </FooterContext.Provider>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** The TypeSafe key Jev needs, checked before it's saved. */
function JevKeyForm() {
  const queryClient = useQueryClient()
  const [apiKey, setApiKey] = useState('')
  const save = useMutation({
    mutationFn: async (key: string) => {
      const test = await testAiChecks({ provider: 'typesafe', apiKey: key })
      if (!test.ok) throw new Error(test.error)
      return saveAiChecks({ provider: 'typesafe', apiKey: key })
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(aiSettingsQuery.queryKey, saved)
      setApiKey('')
    },
  })
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (apiKey.trim().length >= 8) save.mutate(apiKey.trim())
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <FieldLabel htmlFor="decisions-key">TypeSafe key</FieldLabel>
        <a
          href="https://console.typesafe.ai/keys"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline"
        >
          Get a key
          <ExternalLink className="size-3.5" />
        </a>
      </div>
      <div className="flex gap-2">
        <PasswordInput
          id="decisions-key"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          placeholder="Paste your key"
          aria-invalid={Boolean(save.error)}
          className="flex-1"
        />
        <Button type="submit" variant="outline" disabled={apiKey.trim().length < 8 || save.isPending}>
          {save.isPending && <Spinner data-icon="inline-start" />}
          {save.isPending ? 'Checking…' : 'Save'}
        </Button>
      </div>
      {save.error && (
        <Alert variant="destructive">
          <AlertDescription>{save.error.message}</AlertDescription>
        </Alert>
      )}
    </form>
  )
}

/**
 * What runs the decisions on every message: Jev (recommended; on a gateway it runs on the same key, elsewhere it
 * needs a TypeSafe key) or a model on the writing provider's key, such as a small, cheap one.
 */
export function DecisionsPick({
  id,
  settings,
  canEdit = true,
}: {
  id: string
  settings: AiSettings
  canEdit?: boolean
}) {
  const queryClient = useQueryClient()
  const provider = settings.provider ?? ''
  const { items } = decisionOptions(provider, settings.model, settings.decisionsModel)
  const current = settings.decisionsModel ?? (settings.checksKeyHint ? JEV : (settings.model ?? ''))
  const [wantJev, setWantJev] = useState(false)
  const value = wantJev ? JEV : current
  const [typing, setTyping] = useState(false)
  const save = useMutation({
    mutationFn: async (model: string | null) => {
      const test = await testAiDecisions({ model })
      if (!test.ok) throw new Error(test.error)
      return saveAiDecisions({ model })
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(aiSettingsQuery.queryKey, saved)
      toast.success('Decisions model changed')
    },
    onError: (err) => toast.error(err.message),
  })

  function pick(next: string) {
    if (next === OTHER) return setTyping(true)
    if (next === JEV) {
      setWantJev(true)
      // With a saved TypeSafe key Jev takes over at once; otherwise it waits for the key below.
      if (settings.checksKeyHint) save.mutate(null)
      return
    }
    setWantJev(false)
    save.mutate(next)
  }

  return (
    <div className="flex flex-col gap-3">
      {typing ? (
        <Input
          id={id}
          autoFocus
          placeholder="e.g. openai/gpt-5.4-mini"
          onBlur={(e) => {
            if (e.target.value.trim()) pick(e.target.value.trim())
            setTyping(false)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              e.currentTarget.blur()
            }
          }}
        />
      ) : (
        <Select value={value} onValueChange={pick} disabled={!canEdit || save.isPending}>
          <SelectTrigger id={id} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {items.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
            {isGateway(provider) && <SelectItem value={OTHER}>Other model…</SelectItem>}
          </SelectContent>
        </Select>
      )}
      {value === JEV && settings.checksKeyHint && (
        <SecretValue secret={{ name: 'ai.decisions' }} hint={settings.checksKeyHint} label="Decisions key" />
      )}
      {value === JEV && !settings.checksKeyHint && canEdit && <JevKeyForm />}
    </div>
  )
}

/** Decisions on their own, where jobs have a key each: a card with the same choice. */
export function DecisionsCard({ settings, canEdit = true }: { settings: AiSettings; canEdit?: boolean }) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Zap className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <label htmlFor="decisions-card" className="font-medium">
            Decisions
          </label>
          <span className="text-sm text-muted-foreground">
            On every message: does it need a reply, a person, or a label? Is it a trick?
          </span>
        </span>
      </div>
      <DecisionsPick id="decisions-card" settings={settings} canEdit={canEdit} />
    </div>
  )
}
