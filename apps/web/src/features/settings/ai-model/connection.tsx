import type {
  AiEachBody,
  AiProviderId,
  AiSettings,
  EmbeddingProviderId,
  PhotoProviderId,
  VoiceProviderId,
} from '@omni/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Spinner } from '@/components/ui/spinner'
import { aiSettingsQuery, restoreAiEach } from '@/lib/api'
import { FooterContext, type FooterForm } from './footer-form'
import type { SlotChoice } from './model-dialog'
import { type Job, ModelList, SavedKeys } from './model-list'
import { OneKeyConnect, OneKeyPanel, oneKeyService } from './one-key'
import { RoutingChoice } from './routing'

type Mode = 'one' | 'each'

/**
 * Settings → Models, keys & usage. Either one gateway key (OpenRouter, Vercel AI Gateway) runs every job, or
 * each job has its own provider and key; only the chosen way shows, so the two never look like they both apply.
 * Picking the other way changes nothing until Save in the footer, which also saves the one-key form. Jobs set up
 * one by one keep their own dialogs.
 */
export function AiConnection({ settings, canEdit }: { settings: AiSettings; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const service = oneKeyService(settings)
  const live: Mode = service ? 'one' : 'each'
  const [mode, setMode] = useState<Mode>(service || !settings.modelReady ? 'one' : 'each')
  const [form, setForm] = useState<FooterForm | null>(null)
  // Back to separate keys from one key: the jobs as they were, changed here before Save applies them all.
  const restoring = mode === 'each' && live === 'one'
  const [edits, setEdits] = useState<Edits>({})
  const draft = draftOf(settings, edits)
  const restore = useMutation({
    mutationFn: () => restoreAiEach(bodyOf(edits)),
    onSuccess: (next) => {
      queryClient.setQueryData(aiSettingsQuery.queryKey, next)
      setEdits({})
      toast.success('Saved')
    },
    onError: (err) => toast.error(err.message),
  })
  const dirty = restoring ? Boolean(settings.eachSetup) || Object.keys(edits).length > 0 : Boolean(form?.dirty)
  const busy = restore.isPending || Boolean(form?.busy)
  const switched = mode !== live && settings.modelReady

  return (
    <FooterContext.Provider value={setForm}>
      <div className="flex flex-col gap-6">
        <RadioGroup
          value={mode}
          onValueChange={(v) => {
            setMode(v as Mode)
            setEdits({})
          }}
          disabled={!canEdit || busy}
          className="grid gap-2 sm:grid-cols-2"
          aria-label="How AI is connected"
        >
          {[
            {
              id: 'one',
              label: 'One key for everything',
              note: 'OpenRouter or Vercel AI Gateway: any model, one bill',
            },
            { id: 'each', label: 'A key for each job', note: 'Your own OpenAI, Gemini, DeepSeek or other keys' },
          ].map((o) => (
            <label
              key={o.id}
              htmlFor={`mode-${o.id}`}
              className="flex cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 transition-colors hover:bg-accent/60 has-[[data-state=checked]]:border-primary/60 has-[[data-state=checked]]:bg-primary/[0.04]"
            >
              <RadioGroupItem id={`mode-${o.id}`} value={o.id} className="mt-0.5" />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="font-medium">{o.label}</span>
                <span className="text-sm text-muted-foreground">{o.note}</span>
              </span>
            </label>
          ))}
        </RadioGroup>

        {mode === 'one' &&
          (service ? (
            <OneKeyPanel settings={settings} service={service} canEdit={canEdit} />
          ) : canEdit ? (
            <div className="flex flex-col gap-3 rounded-xl border p-4">
              {settings.modelReady && (
                <p className="text-sm text-muted-foreground">Your current models keep working until you save.</p>
              )}
              <OneKeyConnect />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Jobs use separate keys. An owner can switch to one key.</p>
          ))}

        {restoring && (
          <>
            <p className="-mb-3 text-sm text-muted-foreground">
              {settings.eachSetup
                ? 'Your separate keys from before. Change any job, then save.'
                : 'Change the jobs you want on their own key, then save.'}
            </p>
            <ModelList
              settings={draft}
              jobs={['writing', 'photos', 'decisions', 'search', 'voice']}
              onDraft={(job, choice) => {
                const next = { ...edits, [job]: choice }
                setEdits(next)
                return draftOf(settings, next)
              }}
            />
          </>
        )}

        {mode === 'each' && !restoring && (
          <>
            <ModelList settings={settings} jobs={['writing', 'photos', 'decisions', 'search', 'voice']} />
            {settings.provider === 'openrouter' && <RoutingChoice settings={settings} canEdit={canEdit} />}
            {/* Spare keys only matter here: one key for everything has no other keys to switch to. */}
            <SavedKeys settings={settings} canEdit={canEdit} />
          </>
        )}

        {canEdit && (
          <div className="sticky bottom-0 z-10 -mx-4 flex items-center gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur md:-mx-10 md:px-10">
            <span className="flex-1 text-muted-foreground">
              {dirty || switched ? 'You have unsaved changes' : 'All changes saved'}
            </span>
            <Button
              type="button"
              variant="ghost"
              disabled={!(dirty || switched) || busy}
              onClick={() => {
                form?.discard()
                setEdits({})
                setMode(live)
              }}
            >
              Discard
            </Button>
            <Button
              type="button"
              disabled={!dirty || busy}
              onClick={() => (restoring ? restore.mutate() : form?.save())}
            >
              {busy && <Spinner data-icon="inline-start" />}
              {busy ? 'Checking…' : 'Save changes'}
            </Button>
          </div>
        )}
      </div>
    </FooterContext.Provider>
  )
}

type Edits = Partial<Record<Job, SlotChoice | null>>

/**
 * The settings the job list shows while going back to separate keys: the kept setup (or today's, if none), with the
 * changes made here. Key hints are left out: a saved key shows by its provider instead, never another provider's.
 */
function draftOf(s: AiSettings, edits: Edits): AiSettings {
  const base = s.eachSetup ?? s
  const hint = (c: SlotChoice) => (c.apiKey ? c.apiKey.slice(-4) : null)
  const { writing: w, photos: p, search: q, voice: v, decisions: d } = edits
  const next: AiSettings = {
    ...s,
    // Jev with a TypeSafe key is no model on the writing key; anything else is that model.
    decisionsModel: d ? (d.provider === 'typesafe' ? null : d.model) : base.decisionsModel,
    checksKeyHint: d?.provider === 'typesafe' && d.apiKey ? d.apiKey.slice(-4) : s.checksKeyHint,
    provider: w ? (w.provider as AiProviderId) : base.provider,
    model: w ? w.model : base.model,
    baseUrl: w ? w.baseUrl : null,
    apiKeyHint: w ? hint(w) : null,
    photoProvider: p === undefined ? base.photoProvider : ((p?.provider ?? null) as PhotoProviderId | null),
    photoModel: p === undefined ? base.photoModel : (p?.model ?? null),
    photoKeyHint: p ? hint(p) : null,
    embeddingProvider: q === undefined ? base.embeddingProvider : ((q?.provider ?? null) as EmbeddingProviderId | null),
    embeddingModel: q === undefined ? base.embeddingModel : (q?.model ?? null),
    embeddingBaseUrl: q ? q.baseUrl : null,
    embeddingKeyHint: q ? hint(q) : null,
    voiceProvider: v === undefined ? base.voiceProvider : ((v?.provider ?? null) as VoiceProviderId | null),
    voiceModel: v === undefined ? base.voiceModel : (v?.model ?? null),
    voiceKeyHint: v ? hint(v) : null,
  }
  return {
    ...next,
    modelReady: Boolean(next.provider && next.model),
    photoReady: Boolean(next.photoProvider && next.photoModel),
  }
}

/** The changed jobs as the server takes them; a job turned off goes with no provider. */
function bodyOf(edits: Edits): AiEachBody {
  const key = (c: SlotChoice) => (c.apiKey ? { apiKey: c.apiKey } : {})
  const { writing: w, photos: p, search: q, voice: v, decisions: d } = edits
  return {
    ...(d && {
      decisions:
        d.provider === 'typesafe'
          ? { model: null, ...(d.apiKey ? { typesafeKey: d.apiKey } : {}) }
          : { model: d.model },
    }),
    ...(w && {
      writing: { provider: w.provider as AiProviderId, model: w.model, baseUrl: w.baseUrl, ...key(w) },
    }),
    ...(p !== undefined && {
      photos: p
        ? { provider: p.provider as PhotoProviderId, model: p.model, ...key(p) }
        : { provider: null, model: null },
    }),
    ...(q !== undefined && {
      search: q
        ? { provider: q.provider as EmbeddingProviderId, model: q.model, baseUrl: q.baseUrl, ...key(q) }
        : { provider: null, model: null },
    }),
    ...(v !== undefined && {
      voice: v
        ? { provider: v.provider as VoiceProviderId, model: v.model, ...key(v) }
        : { provider: null, model: null },
    }),
  }
}
