import {
  AI_PROVIDERS,
  type AiModelBody,
  type AiProviderId,
  type AiSettings,
  type AiVoiceBody,
  aiModelBody,
  aiVoiceBody,
  VOICE_PROVIDERS,
} from '@omni/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { CheckCircle2, ExternalLink, KeyRound, XCircle } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { ViewTabs } from '@/components/data/view-tabs'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useAbility } from '@/hooks/use-ability'
import { aiSettingsQuery, saveAiModel, saveAiVoice, testAiModel, testAiVoice } from '@/lib/api'
import { cn } from '@/lib/utils'
import { AiUsage } from '../ai-usage'
import { ContentSection } from '../components/content-section'
import { EmbeddingForm } from './embedding-form'

const SERVER_DEFAULT = 'server'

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
          : 'Which AI provider and model write your replies. Use your own API key; you pay the provider directly.'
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
      {tab === 'usage' ? (
        <AiUsage />
      ) : (
        <>
          {data ? <ModelForm settings={data} /> : <Skeleton className="h-72" />}
          {data && <EmbeddingForm settings={data} />}
          {data && <VoiceForm settings={data} />}
        </>
      )}
    </ContentSection>
  )
}

const modelRules = aiModelBody.shape
const voiceRules = aiVoiceBody.shape

/** Adds a server rule's issues for one field, so optional fields are only checked when filled in. */
function check(schema: z.ZodType, value: string, path: string, ctx: z.RefinementCtx) {
  for (const issue of schema.safeParse(value).error?.issues ?? []) {
    ctx.addIssue({ code: 'custom', message: issue.message, path: [path] })
  }
}

// The server's rules, with empty text meaning "not set" the way the form sends it.
const modelForm = z
  .object({ provider: modelRules.provider, model: z.string(), baseUrl: z.string(), apiKey: z.string() })
  .superRefine((b, ctx) => {
    if (b.provider !== null) {
      if (!b.model.trim()) ctx.addIssue({ code: 'custom', message: 'Pick a model', path: ['model'] })
      else check(modelRules.model.unwrap(), b.model, 'model', ctx)
    }
    if (b.provider === 'custom') {
      if (!b.baseUrl.trim()) ctx.addIssue({ code: 'custom', message: 'Enter the server URL', path: ['baseUrl'] })
      else check(modelRules.baseUrl.unwrap().unwrap(), b.baseUrl.trim(), 'baseUrl', ctx)
    }
    if (b.apiKey.trim()) check(modelRules.apiKey.unwrap().unwrap(), b.apiKey, 'apiKey', ctx)
  })
type ModelValues = z.infer<typeof modelForm>

const modelValuesOf = (s: AiSettings): ModelValues => ({
  provider: s.provider,
  model: s.model ?? '',
  baseUrl: s.baseUrl ?? '',
  apiKey: '',
})

const modelBody = (v: ModelValues): AiModelBody => ({
  provider: v.provider,
  model: v.provider ? v.model.trim() : null,
  baseUrl: v.provider === 'custom' ? v.baseUrl.trim() || null : null,
  ...(v.apiKey.trim() ? { apiKey: v.apiKey.trim() } : {}),
})

function ModelForm({ settings }: { settings: AiSettings }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  const test = useMutation({
    mutationFn: testAiModel,
    onMutate: () => setResult(null),
    onSuccess: (r) =>
      setResult(r.ok ? { ok: true, text: `Connected. The model replied “${r.reply}”.` } : { ok: false, text: r.error }),
    onError: (err) => setResult({ ok: false, text: err.message }),
  })
  const save = useMutation({
    mutationFn: saveAiModel,
    onSuccess: (next) => {
      queryClient.setQueryData(aiSettingsQuery.queryKey, next)
      toast.success('AI model saved')
    },
    onError: (err) => toast.error(err.message),
  })
  const form = useAppForm({
    defaultValues: modelValuesOf(settings),
    validators: { onChange: modelForm },
    onSubmit: async ({ value }) => {
      const next = await save.mutateAsync(modelBody(value))
      form.reset(modelValuesOf(next))
    },
  })
  const removeKey = useMutation({
    mutationFn: () =>
      saveAiModel({ provider: settings.provider, model: settings.model, baseUrl: settings.baseUrl, apiKey: null }),
    onSuccess: (next) => {
      queryClient.setQueryData(aiSettingsQuery.queryKey, next)
      form.setFieldValue('apiKey', '')
      toast.success('Saved key removed')
    },
  })

  const values = useStore(form.store, (s) => s.values)
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)
  const { provider, model, baseUrl, apiKey } = values
  const meta = AI_PROVIDERS.find((p) => p.id === provider)
  const keepsSavedKey = provider === settings.provider && settings.apiKeyHint !== null
  const ready = modelForm.safeParse(values).success
  const dirty =
    provider !== settings.provider ||
    (provider !== null && model.trim() !== (settings.model ?? '')) ||
    (provider === 'custom' && baseUrl.trim() !== (settings.baseUrl ?? '')) ||
    apiKey.trim() !== ''

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex max-w-lg flex-col gap-5">
        <form.Field
          name="provider"
          listeners={{
            onChange: ({ value: next, fieldApi }) => {
              fieldApi.form.setFieldValue(
                'model',
                next === settings.provider
                  ? (settings.model ?? '')
                  : (AI_PROVIDERS.find((p) => p.id === next)?.models[0] ?? ''),
              )
              setResult(null)
            },
          }}
        >
          {(field) => (
            <Field>
              <FieldLabel htmlFor="ai-provider">Provider</FieldLabel>
              <Select
                value={field.state.value ?? SERVER_DEFAULT}
                disabled={!canEdit}
                onValueChange={(v) => field.handleChange(v === SERVER_DEFAULT ? null : (v as AiProviderId))}
              >
                <SelectTrigger id="ai-provider" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={SERVER_DEFAULT}>Server default ({settings.envModel})</SelectItem>
                  {AI_PROVIDERS.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {field.state.value === null && (
                <FieldDescription>
                  Uses <code className="rounded bg-muted px-1 py-0.5 text-xs">AI_MODEL</code> and its key from the
                  server’s <code className="rounded bg-muted px-1 py-0.5 text-xs">.env</code> file.
                </FieldDescription>
              )}
            </Field>
          )}
        </form.Field>

        {provider === 'custom' && (
          <form.AppField name="baseUrl">
            {(field) => (
              <field.TextField
                label="Server URL"
                type="url"
                placeholder="http://localhost:11434/v1"
                disabled={!canEdit}
                description="Any OpenAI-compatible server, such as Ollama, LM Studio or vLLM."
              />
            )}
          </form.AppField>
        )}

        {provider !== null && (
          <>
            <form.Field name="model">
              {(field) => {
                const invalid = (field.state.meta.isBlurred || submitted) && !field.state.meta.isValid
                return (
                  <Field data-invalid={invalid}>
                    <FieldLabel htmlFor="ai-model">Model</FieldLabel>
                    <Input
                      id="ai-model"
                      placeholder={provider === 'custom' ? 'llama3.3' : meta?.models[0]}
                      disabled={!canEdit}
                      aria-invalid={invalid}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                    />
                    {meta && meta.models.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        Suggested:
                        {meta.models.map((m) => (
                          <button
                            key={m}
                            type="button"
                            disabled={!canEdit}
                            onClick={() => field.handleChange(m)}
                            className={cn(
                              'rounded-full border px-2 py-0.5 font-mono text-[11px] transition-colors hover:bg-accent',
                              field.state.value === m && 'border-primary bg-primary/5 text-foreground',
                            )}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    )}
                    {invalid && <FieldError errors={field.state.meta.errors} />}
                  </Field>
                )
              }}
            </form.Field>

            <form.Field name="apiKey">
              {(field) => {
                const invalid = (field.state.meta.isBlurred || submitted) && !field.state.meta.isValid
                return (
                  <Field data-invalid={invalid}>
                    <div className="flex items-center justify-between gap-2">
                      <FieldLabel htmlFor="ai-key">API key</FieldLabel>
                      {meta?.keyUrl && (
                        <a
                          href={meta.keyUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                        >
                          Get a {meta.label} key
                          <ExternalLink className="size-3" />
                        </a>
                      )}
                    </div>
                    <Input
                      id="ai-key"
                      type="password"
                      autoComplete="off"
                      placeholder={keepsSavedKey ? `Saved key ending in ${settings.apiKeyHint}` : 'Paste your key'}
                      disabled={!canEdit}
                      aria-invalid={invalid}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                    />
                    <FieldDescription>
                      {keepsSavedKey ? (
                        <span className="flex flex-wrap items-center gap-x-2">
                          <span className="flex items-center gap-1">
                            <KeyRound className="size-3" />
                            Leave blank to keep the saved key.
                          </span>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => removeKey.mutate()}
                              className="underline underline-offset-2 hover:text-foreground"
                            >
                              Remove it
                            </button>
                          )}
                        </span>
                      ) : (
                        'Stored encrypted in your database. Leave blank to use the provider’s key from the server’s .env file.'
                      )}
                    </FieldDescription>
                    {invalid && <FieldError errors={field.state.meta.errors} />}
                  </Field>
                )
              }}
            </form.Field>
          </>
        )}

        {result && (
          <p
            role="status"
            className={cn(
              'flex items-start gap-2 rounded-lg border px-3 py-2.5',
              result.ok
                ? 'border-success/30 bg-success/5 text-success-foreground'
                : 'border-destructive/30 bg-destructive/5 text-destructive',
            )}
          >
            {result.ok ? (
              <CheckCircle2 className="mt-px size-4 shrink-0" />
            ) : (
              <XCircle className="mt-px size-4 shrink-0" />
            )}
            {result.text}
          </p>
        )}

        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!ready || test.isPending}
              onClick={() => test.mutate(modelBody(values))}
            >
              {test.isPending && <Spinner data-icon="inline-start" />}
              Test connection
            </Button>
            <form.SubmitButton disabled={!ready || !dirty}>Save</form.SubmitButton>
          </div>
        )}
      </form>
    </form.AppForm>
  )
}

const VOICE_OFF = 'off'

const voiceForm = z.object({ provider: voiceRules.provider, apiKey: z.string() }).superRefine((b, ctx) => {
  if (b.apiKey.trim()) check(voiceRules.apiKey.unwrap(), b.apiKey, 'apiKey', ctx)
})
type VoiceValues = z.infer<typeof voiceForm>

const voiceBody = (v: VoiceValues): AiVoiceBody => ({
  provider: v.provider,
  model: VOICE_PROVIDERS.find((p) => p.id === v.provider)?.model ?? null,
  ...(v.apiKey.trim() ? { apiKey: v.apiKey.trim() } : {}),
})

/** Speech-to-text so the AI understands customers' voice notes. */
function VoiceForm({ settings }: { settings: AiSettings }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  const test = useMutation({
    mutationFn: testAiVoice,
    onMutate: () => setResult(null),
    onSuccess: (r) => setResult(r.ok ? { ok: true, text: 'The key works.' } : { ok: false, text: r.error }),
  })
  const save = useMutation({
    mutationFn: saveAiVoice,
    onSuccess: (next) => {
      queryClient.setQueryData(aiSettingsQuery.queryKey, next)
      toast.success(next.voiceProvider ? 'Voice notes will be transcribed' : 'Voice notes are off')
    },
    onError: (err) => toast.error(err.message),
  })
  const form = useAppForm({
    defaultValues: { provider: settings.voiceProvider, apiKey: '' },
    validators: { onChange: voiceForm },
    onSubmit: async ({ value }) => {
      const next = await save.mutateAsync(voiceBody(value))
      form.reset({ provider: next.voiceProvider, apiKey: '' })
    },
  })
  const values = useStore(form.store, (s) => s.values)
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)
  const { provider, apiKey } = values
  const meta = VOICE_PROVIDERS.find((p) => p.id === provider)
  // The AI model's key works when it is the same provider.
  const sharesKey = provider !== null && provider === settings.provider && settings.apiKeyHint !== null
  const dirty = provider !== settings.voiceProvider || apiKey.trim() !== ''

  return (
    <section className="flex max-w-lg flex-col gap-4 border-t pt-6">
      <div className="flex flex-col gap-0.5">
        <h3 className="font-semibold text-foreground">Voice notes</h3>
        <p className="text-muted-foreground">
          Turns customers’ voice messages into text, so the AI can answer them and your team can read them. Most chat
          models cannot hear audio, so this uses a separate speech model.
        </p>
      </div>
      <form.Field name="provider" listeners={{ onChange: () => setResult(null) }}>
        {(field) => (
          <Field>
            <FieldLabel htmlFor="voice-provider">Speech-to-text</FieldLabel>
            <Select
              value={field.state.value ?? VOICE_OFF}
              disabled={!canEdit}
              onValueChange={(v) => field.handleChange(v === VOICE_OFF ? null : (v as 'openai' | 'groq'))}
            >
              <SelectTrigger id="voice-provider" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={VOICE_OFF}>Off</SelectItem>
                {VOICE_PROVIDERS.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {provider === 'groq' && (
              <FieldDescription>Fast and low-cost Whisper. Understands Nepali, Hindi and English.</FieldDescription>
            )}
          </Field>
        )}
      </form.Field>
      {meta && (
        <form.Field name="apiKey">
          {(field) => {
            const invalid = (field.state.meta.isBlurred || submitted) && !field.state.meta.isValid
            return (
              <Field data-invalid={invalid}>
                <div className="flex items-center justify-between gap-2">
                  <FieldLabel htmlFor="voice-key">API key</FieldLabel>
                  <a
                    href={meta.keyUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                  >
                    Get a key
                    <ExternalLink className="size-3" />
                  </a>
                </div>
                <Input
                  id="voice-key"
                  type="password"
                  autoComplete="off"
                  disabled={!canEdit}
                  placeholder={
                    settings.voiceKeyHint && provider === settings.voiceProvider
                      ? `Saved key ending in ${settings.voiceKeyHint}`
                      : sharesKey
                        ? 'Uses your AI model key'
                        : 'Paste your key'
                  }
                  aria-invalid={invalid}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                />
                {invalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )
          }}
        </form.Field>
      )}
      {result && (
        <p
          className={cn(
            'flex items-center gap-2 text-[13px]',
            result.ok ? 'text-success-foreground' : 'text-destructive',
          )}
        >
          {result.ok ? <CheckCircle2 className="size-4" /> : <XCircle className="size-4" />}
          {result.text}
        </p>
      )}
      {canEdit && (
        <div className="flex gap-2">
          {provider && (
            <Button
              type="button"
              variant="outline"
              disabled={test.isPending}
              onClick={() => test.mutate(voiceBody(values))}
            >
              {test.isPending && <Spinner data-icon="inline-start" />}
              Test key
            </Button>
          )}
          <Button type="button" disabled={!dirty || save.isPending} onClick={() => void form.handleSubmit()}>
            {save.isPending && <Spinner data-icon="inline-start" />}
            Save
          </Button>
        </div>
      )}
    </section>
  )
}
