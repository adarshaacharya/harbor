import { AI_QUICK_SETUPS, type AiQuickSetupId, type AiSettings } from '@omni/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, ExternalLink, KeyRound, Minus, Zap } from 'lucide-react'
import { useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { PasswordInput } from '@/components/ui/password-input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Spinner } from '@/components/ui/spinner'
import { aiQuickSetup, aiSettingsQuery, onboardingQuery, saveAiChecks, testAiChecks } from '@/lib/api'
import { cn } from '@/lib/utils'

const BADGES: Partial<Record<AiQuickSetupId, string>> = { openrouter: 'Easiest', vercel: 'No extra fee' }

/**
 * Which one-key service runs every job, when one does: writing, photos and search all on that service's single
 * saved key, with no separate keys. Null means the jobs are set up one by one.
 */
export function oneKeyService(s: AiSettings) {
  const preset = AI_QUICK_SETUPS.find((p) => p.id === s.provider)
  if (!preset || !s.apiKeyHint) return null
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

/**
 * Pick a one-key service and paste its key: it's checked with a real reply and a test photo, then runs writing,
 * photos, search and (where the service can) voice notes. Used by setup and by Settings → AI model.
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
  const [choice, setChoice] = useState<string>(initial)
  const [apiKey, setApiKey] = useState('')
  const preset = AI_QUICK_SETUPS.find((p) => p.id === choice)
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
  const ready = apiKey.trim().length >= 8

  return (
    <div className="flex flex-col gap-5">
      <RadioGroup
        value={choice}
        onValueChange={(v) => {
          setChoice(v)
          connect.reset()
        }}
        className="gap-2"
        aria-label="AI service"
      >
        {[...AI_QUICK_SETUPS, ...(extra ? [extra] : [])].map((p) => (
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
        ))}
      </RadioGroup>

      {preset && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready) connect.mutate({ provider: preset.id, apiKey: apiKey.trim() })
          }}
        >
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
                placeholder="Paste your key"
                aria-invalid={Boolean(failed)}
                className="flex-1"
              />
              <Button type="submit" disabled={!ready || connect.isPending}>
                {connect.isPending ? <Spinner data-icon="inline-start" /> : <KeyRound data-icon="inline-start" />}
                {connect.isPending ? 'Checking…' : 'Connect'}
              </Button>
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

/** Settings → AI model: the one-key service in use, or the offer to switch to one. */
export function OneKeyCard({ settings, canEdit }: { settings: AiSettings; canEdit: boolean }) {
  const [open, setOpen] = useState(false)
  const service = oneKeyService(settings)

  return (
    <>
      <div className="flex items-center gap-3 rounded-xl border px-4 py-3.5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <KeyRound className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          {service ? (
            <>
              <span className="font-medium">One key · {service.label}</span>
              <span className="truncate text-sm text-muted-foreground">
                Key ending {settings.apiKeyHint} runs writing, photos and search
              </span>
            </>
          ) : (
            <>
              <span className="font-medium">Use one key for everything</span>
              <span className="truncate text-sm text-muted-foreground">
                OpenRouter, Vercel AI Gateway, OpenAI or Gemini. Replaces the models below.
              </span>
            </>
          )}
        </span>
        {canEdit && (
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            {service ? 'Change' : 'Set up'}
          </Button>
        )}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{service ? 'Change your key' : 'One key for everything'}</DialogTitle>
            <DialogDescription>
              Writing, photos and search run on this key. Voice notes stay as they are if the service can’t do them.
            </DialogDescription>
          </DialogHeader>
          <OneKeyConnect initial={service?.id} onConnected={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  )
}

/**
 * The optional Decisions model (TypeSafe's Jev): a separate key, so it's offered on its own after the main
 * connection. Without it everything still works; with it small messages skip the costly model.
 */
export function DecisionsCard({ settings }: { settings: AiSettings }) {
  const queryClient = useQueryClient()
  const [apiKey, setApiKey] = useState('')
  const turnOn = useMutation({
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

  if (settings.checksKeyHint) {
    return (
      <div className="flex items-center gap-3 rounded-xl border px-4 py-3.5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-success/15 text-success-foreground">
          <Zap className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-medium">Decisions are on</span>
          <span className="truncate text-sm text-muted-foreground">
            Key ending {settings.checksKeyHint}. Small messages skip the costly model.
          </span>
        </span>
      </div>
    )
  }

  return (
    <form
      className="flex flex-col gap-3 rounded-xl border p-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (apiKey.trim().length >= 8) turnOn.mutate(apiKey.trim())
      }}
    >
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Zap className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2 font-medium">
            Save on AI costs
            <Badge variant="secondary">Optional</Badge>
          </span>
          <span className="text-sm text-muted-foreground">
            Add Decisions: messages like “ok” and “thanks” skip the costly model, upset customers reach your team
            sooner, and labels are added for you.
          </span>
        </span>
      </div>
      <Field>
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
            aria-invalid={Boolean(turnOn.error)}
            className="flex-1"
          />
          <Button type="submit" variant="outline" disabled={apiKey.trim().length < 8 || turnOn.isPending}>
            {turnOn.isPending && <Spinner data-icon="inline-start" />}
            {turnOn.isPending ? 'Checking…' : 'Turn on'}
          </Button>
        </div>
      </Field>
      {turnOn.error && (
        <Alert variant="destructive">
          <AlertDescription>{turnOn.error.message}</AlertDescription>
        </Alert>
      )}
    </form>
  )
}
