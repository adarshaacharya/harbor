import type { AiSettings } from '@omni/shared'
import { useState } from 'react'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { ModelList, SavedKeys } from './model-list'
import { OneKeyConnect, OneKeyPanel, oneKeyService } from './one-key'
import { RoutingChoice } from './routing'

type Mode = 'one' | 'each'

/**
 * Settings → Models, keys & usage. Either one gateway key (OpenRouter, Vercel AI Gateway) runs every job, or
 * each job has its own provider and key; only the chosen way shows, so the two never look like they both apply.
 * Decisions is one of the jobs either way.
 */
export function AiConnection({ settings, canEdit }: { settings: AiSettings; canEdit: boolean }) {
  const service = oneKeyService(settings)
  const [mode, setMode] = useState<Mode>(service || !settings.modelReady ? 'one' : 'each')

  return (
    <div className="flex flex-col gap-6">
      <RadioGroup
        value={mode}
        onValueChange={(v) => setMode(v as Mode)}
        disabled={!canEdit}
        className="grid gap-2 sm:grid-cols-2"
        aria-label="How AI is connected"
      >
        {[
          { id: 'one', label: 'One key for everything', note: 'OpenRouter or Vercel AI Gateway: any model, one bill' },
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
          <div className="flex flex-col gap-3">
            <OneKeyPanel settings={settings} service={service} canEdit={canEdit} />
          </div>
        ) : canEdit ? (
          <div className="flex flex-col gap-3 rounded-xl border p-4">
            {/* Picking this way changes nothing on its own; connecting a key does. */}
            {settings.modelReady && (
              <p className="text-sm text-muted-foreground">Your current models keep working until you connect.</p>
            )}
            <OneKeyConnect />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Jobs use separate keys. An owner can switch to one key.</p>
        ))}

      {mode === 'each' && (
        <ModelList settings={settings} jobs={['writing', 'photos', 'decisions', 'search', 'voice']} />
      )}

      {settings.provider === 'openrouter' && <RoutingChoice settings={settings} canEdit={canEdit} />}

      {settings.savedKeys.length > 0 && <SavedKeys settings={settings} canEdit={canEdit} />}
    </div>
  )
}
