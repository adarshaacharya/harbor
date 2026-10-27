import {
  type AiEmbeddingBody,
  type AiSettings,
  aiEmbeddingBody,
  EMBEDDING_PROVIDERS,
  type EmbeddingProviderId,
} from '@omni/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, ExternalLink, TriangleAlert, XCircle } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { useAppForm } from '@/components/form'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { useAbility } from '@/hooks/use-ability'
import { aiSettingsQuery, saveAiEmbedding, testAiEmbedding } from '@/lib/api'
import { cn } from '@/lib/utils'

const SERVER_DEFAULT = 'server'
const rules = aiEmbeddingBody.shape

// The server's rules, with empty text meaning "not set" the way the form sends it.
const embeddingForm = z
  .object({ provider: rules.provider, model: z.string(), baseUrl: z.string(), apiKey: z.string() })
  .superRefine((b, ctx) => {
    if (b.provider !== null && !b.model.trim())
      ctx.addIssue({ code: 'custom', message: 'Pick a model', path: ['model'] })
    if (b.provider === 'custom' && !z.url().safeParse(b.baseUrl.trim()).success)
      ctx.addIssue({ code: 'custom', message: 'Enter the server URL', path: ['baseUrl'] })
    if (b.apiKey.trim() && b.apiKey.trim().length < 8)
      ctx.addIssue({ code: 'custom', message: 'That key looks too short', path: ['apiKey'] })
  })
type EmbeddingValues = z.infer<typeof embeddingForm>

const valuesOf = (s: AiSettings): EmbeddingValues => ({
  provider: s.embeddingProvider,
  model: s.embeddingModel ?? '',
  baseUrl: s.embeddingBaseUrl ?? '',
  apiKey: '',
})

const bodyOf = (v: EmbeddingValues): AiEmbeddingBody => ({
  provider: v.provider,
  model: v.provider ? v.model.trim() : null,
  baseUrl: v.provider === 'custom' ? v.baseUrl.trim() || null : null,
  ...(v.apiKey.trim() ? { apiKey: v.apiKey.trim() } : {}),
})

/** The embedding model behind search by meaning in past chats and the knowledge base. Every shop needs one. */
export function EmbeddingForm({ settings }: { settings: AiSettings }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  const test = useMutation({
    mutationFn: testAiEmbedding,
    onMutate: () => setResult(null),
    onSuccess: (r) =>
      setResult(r.ok ? { ok: true, text: 'Connected. The model works.' } : { ok: false, text: r.error }),
    onError: (err) => setResult({ ok: false, text: err.message }),
  })
  const save = useMutation({
    mutationFn: saveAiEmbedding,
    onSuccess: (next) => {
      queryClient.setQueryData(aiSettingsQuery.queryKey, next)
      toast.success('Embedding model saved. Chats and knowledge are indexed again in the background.')
    },
    onError: (err) => toast.error(err.message),
  })
  const form = useAppForm({
    defaultValues: valuesOf(settings),
    validators: { onChange: embeddingForm },
    onSubmit: async ({ value }) => {
      const next = await save.mutateAsync(bodyOf(value))
      form.reset(valuesOf(next))
    },
  })

  const values = useStore(form.store, (s) => s.values)
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)
  const { provider, model, baseUrl, apiKey } = values
  const meta = EMBEDDING_PROVIDERS.find((p) => p.id === provider)
  const missing = settings.embeddingProvider === null && settings.envEmbedding === null
  const savedKey = provider === settings.embeddingProvider ? settings.embeddingKeyHint : null
  const sharesKey = provider !== null && provider === settings.provider && settings.apiKeyHint !== null
  const ready = embeddingForm.safeParse(values).success && !(provider === null && settings.envEmbedding === null)
  const dirty =
    provider !== settings.embeddingProvider ||
    (provider !== null && model.trim() !== (settings.embeddingModel ?? '')) ||
    (provider === 'custom' && baseUrl.trim() !== (settings.embeddingBaseUrl ?? '')) ||
    apiKey.trim() !== ''

  return (
    <section className="flex max-w-lg flex-col gap-4 border-t pt-6">
      <div className="flex flex-col gap-0.5">
        <h3 className="font-semibold text-foreground">Embedding model</h3>
        <p className="text-muted-foreground">
          Lets the AI search past chats and your knowledge base by meaning, so “red dress” finds “maroon kurta” and
          “paisa firta” finds your refund policy. Chat models cannot do this, so it uses a separate, low-cost model.
        </p>
      </div>

      {missing && (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>Required</AlertTitle>
          <AlertDescription>
            Pick an embedding model. Until then the AI only finds messages and knowledge with the exact words.
          </AlertDescription>
        </Alert>
      )}

      <form.Field
        name="provider"
        listeners={{
          onChange: ({ value: next, fieldApi }) => {
            fieldApi.form.setFieldValue(
              'model',
              next === settings.embeddingProvider
                ? (settings.embeddingModel ?? '')
                : (EMBEDDING_PROVIDERS.find((p) => p.id === next)?.models[0] ?? ''),
            )
            setResult(null)
          },
        }}
      >
        {(field) => (
          <Field>
            <FieldLabel htmlFor="embedding-provider">Provider</FieldLabel>
            <Select
              value={field.state.value ?? SERVER_DEFAULT}
              disabled={!canEdit}
              onValueChange={(v) => field.handleChange(v === SERVER_DEFAULT ? null : (v as EmbeddingProviderId))}
            >
              <SelectTrigger id="embedding-provider" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={SERVER_DEFAULT}>
                  {settings.envEmbedding ? `Server default (${settings.envEmbedding})` : 'Not set'}
                </SelectItem>
                {EMBEDDING_PROVIDERS.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {field.state.value === null && settings.envEmbedding && (
              <FieldDescription>
                Uses <code className="rounded bg-muted px-1 py-0.5 text-xs">OPENAI_API_KEY</code> from the server’s{' '}
                <code className="rounded bg-muted px-1 py-0.5 text-xs">.env</code> file.
              </FieldDescription>
            )}
            {provider !== null && provider !== settings.embeddingProvider && settings.embeddingProvider !== null && (
              <FieldDescription>
                Changing the model indexes everything again, which takes a few minutes.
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
              description="Any OpenAI-compatible server, such as Ollama with nomic-embed-text."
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
                  <FieldLabel htmlFor="embedding-model">Model</FieldLabel>
                  <Input
                    id="embedding-model"
                    placeholder={provider === 'custom' ? 'nomic-embed-text' : meta?.models[0]}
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
                    <FieldLabel htmlFor="embedding-key">API key</FieldLabel>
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
                    id="embedding-key"
                    type="password"
                    autoComplete="off"
                    disabled={!canEdit}
                    placeholder={
                      savedKey
                        ? `Saved key ending in ${savedKey}`
                        : sharesKey
                          ? 'Uses your AI model key'
                          : 'Paste your key'
                    }
                    aria-invalid={invalid}
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                  />
                  <FieldDescription>
                    Stored encrypted. Leave blank to use{' '}
                    {sharesKey ? 'your AI model key' : 'the saved key or the server’s .env'}.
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
          <Button
            type="button"
            variant="outline"
            disabled={!ready || test.isPending}
            onClick={() => test.mutate(bodyOf(values))}
          >
            {test.isPending && <Spinner data-icon="inline-start" />}
            Test connection
          </Button>
          <Button type="button" disabled={!ready || !dirty || save.isPending} onClick={() => void form.handleSubmit()}>
            {save.isPending && <Spinner data-icon="inline-start" />}
            Save
          </Button>
        </div>
      )}
    </section>
  )
}
