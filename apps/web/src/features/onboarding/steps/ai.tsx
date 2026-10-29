import { AI_QUICK_SETUPS, type AiQuickSetupId, type AiSettings } from '@omni/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, ExternalLink, Minus } from 'lucide-react'
import { useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { PasswordInput } from '@/components/ui/password-input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { ModelList } from '@/features/settings/ai-model'
import { aiQuickSetup, aiSettingsQuery, onboardingQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { AiPreview } from '../preview'
import { StepLayout, type StepProps } from '../step-layout'

type Choice = AiQuickSetupId | 'other'

/** What each job runs on now, for the "connected" summary. */
function jobs(s: AiSettings) {
  return [
    { job: 'Writing replies', model: s.modelReady ? s.model : null },
    { job: 'Reading photos', model: s.photoReady ? s.photoModel : null },
    { job: 'Search', model: s.embeddingProvider ? s.embeddingModel : null },
    { job: 'Voice notes', model: s.voiceProvider ? s.voiceModel : null },
  ]
}

export function AiStep({ ai, done, onNext, onBack }: StepProps & { ai: AiSettings; done: boolean }) {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState(!done)
  const [choice, setChoice] = useState<Choice>('openrouter')
  const [apiKey, setApiKey] = useState('')
  const preset = AI_QUICK_SETUPS.find((p) => p.id === choice)

  const connect = useMutation({
    mutationFn: aiQuickSetup,
    onSuccess: async (result) => {
      if (!result.ok) return
      queryClient.setQueryData(aiSettingsQuery.queryKey, result.settings)
      await queryClient.invalidateQueries({ queryKey: onboardingQuery.queryKey })
      setApiKey('')
      setEditing(false)
    },
  })
  const failed = connect.data && !connect.data.ok ? connect.data.error : connect.error?.message

  if (!editing) {
    return (
      <StepLayout
        title="Your AI is connected"
        desc="These run with your key. You pay your AI provider directly."
        onBack={onBack}
        next={{ onClick: onNext }}
        preview={<AiPreview connected />}
      >
        <div className="overflow-hidden rounded-xl border">
          {jobs(ai).map(({ job, model }) => (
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
        <Button variant="outline" className="self-start" onClick={() => setEditing(true)}>
          Use a different key
        </Button>
      </StepLayout>
    )
  }

  return (
    <StepLayout
      title="Connect your AI"
      desc="Paste one key and the AI can write replies, read photos and search your products."
      onBack={onBack}
      preview={<AiPreview connected={false} />}
      next={
        choice === 'other'
          ? { onClick: onNext, disabled: !done, hint: done ? undefined : 'Set up Writing and Photos first' }
          : {
              label: connect.isPending ? 'Checking your key…' : 'Connect',
              pending: connect.isPending,
              disabled: apiKey.trim().length < 8,
              onClick: () => preset && connect.mutate({ provider: preset.id, apiKey: apiKey.trim() }),
            }
      }
    >
      <RadioGroup
        value={choice}
        onValueChange={(v) => {
          setChoice(v as Choice)
          connect.reset()
        }}
        className="gap-2"
        aria-label="AI provider"
      >
        {[
          ...AI_QUICK_SETUPS,
          {
            id: 'other' as const,
            label: 'Another provider',
            note: 'DeepSeek, Anthropic, Groq, your own server and more.',
          },
        ].map((p) => (
          <label
            key={p.id}
            htmlFor={`ai-${p.id}`}
            className="flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 transition-colors hover:bg-accent/60 has-[[data-state=checked]]:border-primary/60 has-[[data-state=checked]]:bg-primary/[0.04]"
          >
            <RadioGroupItem id={`ai-${p.id}`} value={p.id} className="mt-0.5" />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex items-center gap-2 font-medium">
                {p.label}
                {p.id === 'openrouter' && <Badge variant="secondary">Easiest</Badge>}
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
            if (apiKey.trim().length >= 8) connect.mutate({ provider: preset.id, apiKey: apiKey.trim() })
          }}
        >
          <Field>
            <div className="flex items-center justify-between gap-3">
              <FieldLabel htmlFor="ai-key">{preset.label} key</FieldLabel>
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
            <PasswordInput
              id="ai-key"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="Paste your key"
              aria-invalid={Boolean(failed)}
            />
          </Field>
          {failed && (
            <Alert variant="destructive">
              <AlertDescription>{failed}</AlertDescription>
            </Alert>
          )}
        </form>
      )}

      {choice === 'other' && <ModelList settings={ai} />}
    </StepLayout>
  )
}
