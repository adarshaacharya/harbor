import { AI_PROVIDERS, type AiModelBody, type AiProviderId, type AiSettings } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, ExternalLink, KeyRound, XCircle } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useAbility } from '@/hooks/use-ability'
import { aiSettingsQuery, saveAiModel, testAiModel } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection } from '../components/content-section'

const SERVER_DEFAULT = 'server'

export function SettingsAiModel() {
  const { data } = useQuery(aiSettingsQuery)
  return (
    <ContentSection
      title="AI model"
      desc="Which AI provider and model write your replies. Use your own API key; you pay the provider directly."
    >
      {data ? <ModelForm settings={data} /> : <Skeleton className="h-72" />}
    </ContentSection>
  )
}

function ModelForm({ settings }: { settings: AiSettings }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const [provider, setProvider] = useState<AiProviderId | null>(settings.provider)
  const [model, setModel] = useState(settings.model ?? '')
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl ?? '')
  const [apiKey, setApiKey] = useState('')
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  const meta = AI_PROVIDERS.find((p) => p.id === provider)
  const keepsSavedKey = provider === settings.provider && settings.apiKeyHint !== null
  const body = (): AiModelBody => ({
    provider,
    model: provider ? model.trim() : null,
    baseUrl: provider === 'custom' ? baseUrl.trim() || null : null,
    ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
  })
  const ready = provider === null || (model.trim() && (provider !== 'custom' || baseUrl.trim()))
  const dirty =
    provider !== settings.provider ||
    (provider !== null && model.trim() !== (settings.model ?? '')) ||
    (provider === 'custom' && baseUrl.trim() !== (settings.baseUrl ?? '')) ||
    apiKey.trim() !== ''

  const onSaved = (next: AiSettings) => {
    queryClient.setQueryData(aiSettingsQuery.queryKey, next)
    setApiKey('')
  }
  const test = useMutation({
    mutationFn: () => testAiModel(body()),
    onMutate: () => setResult(null),
    onSuccess: (r) =>
      setResult(r.ok ? { ok: true, text: `Connected. The model replied “${r.reply}”.` } : { ok: false, text: r.error }),
    onError: (err) => setResult({ ok: false, text: err.message }),
  })
  const save = useMutation({
    mutationFn: () => saveAiModel(body()),
    onSuccess: (next) => {
      onSaved(next)
      toast.success('AI model saved')
    },
    onError: (err) => toast.error(err.message),
  })
  const removeKey = useMutation({
    mutationFn: () =>
      saveAiModel({ provider: settings.provider, model: settings.model, baseUrl: settings.baseUrl, apiKey: null }),
    onSuccess: (next) => {
      onSaved(next)
      toast.success('Saved key removed')
    },
  })

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate()
      }}
      className="flex max-w-lg flex-col gap-5"
    >
      <Field>
        <FieldLabel htmlFor="ai-provider">Provider</FieldLabel>
        <Select
          value={provider ?? SERVER_DEFAULT}
          disabled={!canEdit}
          onValueChange={(v) => {
            const next = v === SERVER_DEFAULT ? null : (v as AiProviderId)
            setProvider(next)
            setModel(
              next === settings.provider
                ? (settings.model ?? '')
                : (AI_PROVIDERS.find((p) => p.id === next)?.models[0] ?? ''),
            )
            setResult(null)
          }}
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
        {provider === null && (
          <FieldDescription>
            Uses <code className="rounded bg-muted px-1 py-0.5 text-xs">AI_MODEL</code> and its key from the server’s{' '}
            <code className="rounded bg-muted px-1 py-0.5 text-xs">.env</code> file.
          </FieldDescription>
        )}
      </Field>

      {provider === 'custom' && (
        <Field>
          <FieldLabel htmlFor="ai-url">Server URL</FieldLabel>
          <Input
            id="ai-url"
            type="url"
            placeholder="http://localhost:11434/v1"
            disabled={!canEdit}
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
          />
          <FieldDescription>Any OpenAI-compatible server, such as Ollama, LM Studio or vLLM.</FieldDescription>
        </Field>
      )}

      {provider !== null && (
        <>
          <Field>
            <FieldLabel htmlFor="ai-model">Model</FieldLabel>
            <Input
              id="ai-model"
              placeholder={provider === 'custom' ? 'llama3.3' : meta?.models[0]}
              disabled={!canEdit}
              value={model}
              onChange={(e) => setModel(e.target.value)}
            />
            {meta && meta.models.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                Suggested:
                {meta.models.map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setModel(m)}
                    className={cn(
                      'rounded-full border px-2 py-0.5 font-mono text-[11px] transition-colors hover:bg-accent',
                      model === m && 'border-primary bg-primary/5 text-foreground',
                    )}
                  >
                    {m}
                  </button>
                ))}
              </div>
            )}
          </Field>

          <Field>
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
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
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
          </Field>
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
          <Button type="button" variant="outline" disabled={!ready || test.isPending} onClick={() => test.mutate()}>
            {test.isPending && <Spinner data-icon="inline-start" />}
            Test connection
          </Button>
          <Button type="submit" disabled={!ready || !dirty || save.isPending}>
            {save.isPending && <Spinner data-icon="inline-start" />}
            Save
          </Button>
        </div>
      )}
    </form>
  )
}
