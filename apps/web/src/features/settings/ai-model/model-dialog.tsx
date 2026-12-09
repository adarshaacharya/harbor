import type { AiSettings, SecretName } from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useQueryClient } from '@tanstack/react-query'
import { ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { SecretValue } from '@/components/secret-value'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FieldGroup } from '@/components/ui/field'
import { Label } from '@/components/ui/label'
import { aiSettingsQuery } from '@/lib/api'

type Provider = {
  id: string
  label: string
  models: readonly string[]
  keyUrl: string | null
  /** Comes with its one model, so there is nothing to pick. */
  fixed?: boolean
}

/** What is sent to the server: the same shape for the chat, search and voice models. */
export type SlotChoice = { provider: string; model: string; baseUrl: string | null; apiKey?: string }

/** One of the models the AI uses (replies, search, voice notes), as the dialog edits it. */
export type ModelSlot = {
  title: string
  description: string
  providers: readonly Provider[]
  /** Voice providers come with their one model, so there is nothing to pick. */
  fixedModel?: boolean
  saved: { provider: string | null; model: string | null; baseUrl: string | null; keyHint: string | null }
  /** Which saved key this job uses, so it can be shown again. */
  secret: SecretName
  /** Saved keys of other models this one can reuse, by provider, with whose key it is ("writing model"). */
  sharedKeys: { provider: string; from: string }[]
  /** Saving only changes the page's draft (the page's own Save applies it), so the cached settings stay. */
  local?: boolean
  /** Search and voice notes can be turned off; replies can't. */
  canTurnOff: boolean
  test: (choice: SlotChoice) => Promise<{ ok: true } | { ok: false; error: string }>
  save: (choice: SlotChoice | null) => Promise<AiSettings>
}

const OTHER = '__other'

const values = (slot: ModelSlot, provider: string | null) => {
  const meta = slot.providers.find((p) => p.id === provider)
  const same = provider !== null && provider === slot.saved.provider
  const savedModel = same ? (slot.saved.model ?? '') : ''
  const listed = meta?.models.includes(savedModel)
  return {
    provider: provider ?? '',
    choice: listed ? savedModel : savedModel || !meta?.models.length ? OTHER : (meta?.models[0] ?? OTHER),
    model: listed ? '' : savedModel,
    baseUrl: same ? (slot.saved.baseUrl ?? '') : '',
    apiKey: '',
  }
}
type Values = ReturnType<typeof values>

const modelOf = (v: Values) => (v.choice === OTHER ? v.model.trim() : v.choice)

/** Edits one model: provider, model and key. Saving checks the key with the provider first. */
export function ModelDialog({ slot, onClose }: { slot: ModelSlot | null; onClose: () => void }) {
  return (
    <Dialog open={slot !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">{slot && <SlotForm slot={slot} onDone={onClose} />}</DialogContent>
    </Dialog>
  )
}

function SlotForm({ slot, onDone }: { slot: ModelSlot; onDone: () => void }) {
  const queryClient = useQueryClient()
  const [error, setError] = useState<Error | null>(null)
  const [turningOff, setTurningOff] = useState(false)

  const fixedFor = (provider: string) =>
    Boolean(slot.fixedModel || slot.providers.find((p) => p.id === provider)?.fixed)
  const keySaved = (provider: string) =>
    (provider === slot.saved.provider && slot.saved.keyHint !== null) ||
    slot.sharedKeys.some((k) => k.provider === provider)
  const rules = z
    .object({ provider: z.string(), choice: z.string(), model: z.string(), baseUrl: z.string(), apiKey: z.string() })
    .superRefine((v, ctx) => {
      if (!v.provider) ctx.addIssue({ code: 'custom', message: 'Choose a provider', path: ['provider'] })
      if (!fixedFor(v.provider) && v.choice === OTHER && !v.model.trim())
        ctx.addIssue({ code: 'custom', message: 'Enter the model name', path: ['model'] })
      if (v.provider === 'custom' && !z.url().safeParse(v.baseUrl.trim()).success)
        ctx.addIssue({ code: 'custom', message: 'Enter the server address', path: ['baseUrl'] })
      // Keys are only ever read from here, so a provider (other than your own server) needs one.
      if (v.provider && v.provider !== 'custom' && !v.apiKey.trim() && !keySaved(v.provider))
        ctx.addIssue({ code: 'custom', message: 'Paste your API key', path: ['apiKey'] })
      if (v.apiKey.trim() && v.apiKey.trim().length < 8)
        ctx.addIssue({ code: 'custom', message: 'That key looks too short', path: ['apiKey'] })
    })

  const finish = (next: AiSettings, message: string) => {
    if (!slot.local) {
      queryClient.setQueryData(aiSettingsQuery.queryKey, next)
      toast.success(message)
    }
    onDone()
  }
  const single = slot.providers.length === 1
  const form = useAppForm({
    // With one provider there is nothing to pick, so it is chosen and its picker hidden.
    defaultValues: values(slot, slot.saved.provider ?? (single ? (slot.providers[0]?.id ?? null) : null)),
    validators: { onChange: rules },
    onSubmit: async ({ value }) => {
      setError(null)
      const choice: SlotChoice = {
        provider: value.provider,
        model: fixedFor(value.provider)
          ? (slot.providers.find((p) => p.id === value.provider)?.models[0] ?? '')
          : modelOf(value),
        baseUrl: value.provider === 'custom' ? value.baseUrl.trim() : null,
        ...(value.apiKey.trim() ? { apiKey: value.apiKey.trim() } : {}),
      }
      const check = await slot.test(choice).catch((err: Error) => ({ ok: false as const, error: err.message }))
      if (!check.ok) {
        setError(new Error(check.error))
        return
      }
      finish(await slot.save(choice), `${slot.title}: saved`)
    },
  })

  const provider = useStore(form.store, (s) => s.values.provider)
  // The saved key shows in one masked field; Replace swaps it for an empty one.
  const hasSaved = provider === slot.saved.provider && Boolean(slot.saved.keyHint)
  const [replacing, setReplacing] = useState(false)
  const choice = useStore(form.store, (s) => s.values.choice)
  const meta = slot.providers.find((p) => p.id === provider)

  const turnOff = async () => {
    setTurningOff(true)
    try {
      finish(await slot.save(null), `${slot.title}: turned off`)
    } catch (err) {
      setError(err as Error)
    } finally {
      setTurningOff(false)
    }
  }

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-6">
        <DialogHeader>
          <DialogTitle>{slot.title}</DialogTitle>
          <DialogDescription>{slot.description}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          {!single && (
            <form.AppField
              name="provider"
              listeners={{
                onChange: ({ value }) => {
                  const next = values(slot, value)
                  form.setFieldValue('choice', next.choice)
                  form.setFieldValue('model', next.model)
                  form.setFieldValue('baseUrl', next.baseUrl)
                  setError(null)
                },
              }}
            >
              {(field) => (
                <field.SelectField
                  label="Provider"
                  placeholder="Choose a provider"
                  options={slot.providers.map((p) => ({ value: p.id, label: p.label }))}
                />
              )}
            </form.AppField>
          )}

          {provider === 'custom' && (
            <form.AppField name="baseUrl">
              {(field) => <field.TextField label="Server address" type="url" placeholder="http://localhost:11434/v1" />}
            </form.AppField>
          )}

          {provider && !fixedFor(provider) && meta && meta.models.length > 0 && (
            <form.AppField name="choice">
              {(field) => (
                <field.SelectField
                  label="Model"
                  options={[
                    ...meta.models.map((m) => ({ value: m, label: m })),
                    { value: OTHER, label: 'Another model…' },
                  ]}
                />
              )}
            </form.AppField>
          )}
          {provider && !fixedFor(provider) && (choice === OTHER || !meta?.models.length) && (
            <form.AppField name="model">
              {(field) => (
                <field.TextField
                  label={meta?.models.length ? 'Model name' : 'Model'}
                  placeholder={provider === 'custom' ? 'llama3.3' : 'As your provider names it'}
                  autoComplete="off"
                />
              )}
            </form.AppField>
          )}

          {provider && provider !== 'custom' && hasSaved && !replacing && (
            <div className="flex flex-col gap-1.5">
              <Label>API key</Label>
              <SecretValue
                secret={{ name: slot.secret }}
                hint={slot.saved.keyHint}
                label="API key"
                onEdit={(current) => {
                  form.setFieldValue('apiKey', current)
                  setReplacing(true)
                }}
              />
            </div>
          )}
          {provider && provider !== 'custom' && (!hasSaved || replacing) && (
            <form.AppField name="apiKey">
              {(field) => (
                <field.PasswordField
                  label={
                    <span className="flex w-full items-center justify-between gap-2">
                      API key
                      {meta?.keyUrl && (
                        <a
                          href={meta.keyUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-1 text-xs font-normal text-muted-foreground hover:text-foreground"
                        >
                          Get a key
                          <ExternalLink className="size-3" />
                        </a>
                      )}
                    </span>
                  }
                  autoComplete="off"
                  placeholder={
                    hasSaved
                      ? 'Paste your key'
                      : slot.sharedKeys.find((k) => k.provider === provider)
                        ? `Uses your ${slot.sharedKeys.find((k) => k.provider === provider)?.from} key`
                        : 'Paste your key'
                  }
                />
              )}
            </form.AppField>
          )}
          {hasSaved && replacing && (
            <button
              type="button"
              className="-mt-2 w-fit text-xs text-muted-foreground hover:text-foreground"
              onClick={() => {
                form.setFieldValue('apiKey', '')
                setReplacing(false)
              }}
            >
              Keep the saved key
            </button>
          )}
        </FieldGroup>
        <form.FormError error={error} />
        <DialogFooter className="gap-2">
          {slot.canTurnOff && slot.saved.provider && (
            <Button
              type="button"
              variant="ghost"
              className="sm:me-auto"
              disabled={turningOff}
              onClick={() => void turnOff()}
            >
              Turn off
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton>Save</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
