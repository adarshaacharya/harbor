import {
  AI_TONES,
  type AiSettings,
  type AiTone,
  type BusinessProfile,
  type UpdateAiSettingsBody,
  updateAiSettingsBody,
} from '@omni/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { BookOpen, Cpu, MessageSquareText, Users } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useAbility } from '@/hooks/use-ability'
import { aiSettingsQuery, knowledgeQuery, updateAiSettings } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection, SettingsBox } from '../components/content-section'
import { Playground } from './playground'
import { Practice } from './practice'
import { QualityCard } from './quality-card'

const TONES: Record<AiTone, { label: string; sample: string }> = {
  friendly: { label: 'Friendly', sample: 'Hi! 😊 Yes, we have it in maroon. Want a photo?' },
  professional: { label: 'Professional', sample: 'Hello. Yes, it is available in maroon. Shall I send a photo?' },
  casual: { label: 'Casual', sample: 'Hey! Yep, got it in maroon 🔥 want to see it?' },
}

export const LANGUAGES = [
  { value: 'auto', label: 'Match the customer' },
  { value: 'English', label: 'English' },
  { value: 'Nepali', label: 'Nepali' },
  { value: 'Hindi', label: 'Hindi' },
]

export const BUSINESS: { key: keyof BusinessProfile; label: string; placeholder: string; long?: boolean }[] = [
  {
    key: 'about',
    label: 'About the shop',
    placeholder: 'e.g. Handmade cotton kurtas and sarees, made in Kathmandu since 2015.',
    long: true,
  },
  { key: 'hours', label: 'Opening hours', placeholder: 'e.g. Sun–Fri 10am–7pm, closed Saturdays' },
  { key: 'location', label: 'Location', placeholder: 'e.g. New Road, Kathmandu (near Bishal Bazar)' },
  { key: 'contact', label: 'Contact', placeholder: 'e.g. 01-5555555 · kurtahouse.com.np' },
  {
    key: 'delivery',
    label: 'Delivery',
    placeholder: 'e.g. Inside Kathmandu valley NPR 100, 1–2 days. Outside the valley NPR 200, 3–5 days by courier.',
    long: true,
  },
  {
    key: 'payments',
    label: 'Payment',
    placeholder: 'e.g. Cash on delivery, eSewa, Khalti or bank transfer.',
    long: true,
  },
  {
    key: 'returns',
    label: 'Returns and exchanges',
    placeholder: 'e.g. Exchange within 7 days if unused, with the tag on. No refunds on sale items.',
    long: true,
  },
]

type Draft = Required<Omit<UpdateAiSettingsBody, 'enabled'>> & { business: BusinessProfile }

const rules = updateAiSettingsBody.shape
const aiForm = z.object({
  assistantName: rules.assistantName.unwrap(),
  tone: rules.tone.unwrap(),
  language: rules.language.unwrap(),
  instructions: rules.instructions.unwrap(),
  avoid: rules.avoid.unwrap(),
  business: rules.business.unwrap(),
})

const draftOf = (s: AiSettings): Draft => ({
  assistantName: s.assistantName,
  tone: s.tone,
  language: s.language,
  instructions: s.instructions,
  avoid: s.avoid,
  business: s.business,
})

export function SettingsAi() {
  const { data } = useQuery(aiSettingsQuery)
  const canEdit = useAbility().can('update', 'Workspace')
  const [trying, setTrying] = useState(false)
  const [practising, setPractising] = useState(false)

  return (
    <ContentSection
      title="AI assistant"
      desc="How your assistant talks to customers and what it knows about your shop. Changes apply to the next reply."
      action={
        canEdit && (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setPractising(true)}>
              <Users />
              Practice chats
            </Button>
            <Button variant="outline" size="sm" onClick={() => setTrying(true)}>
              <MessageSquareText />
              Try it
            </Button>
          </div>
        )
      }
    >
      <QualityCard />
      {data ? <AiForm settings={data} canEdit={canEdit} /> : <Skeleton className="h-96" />}
      {canEdit && <Playground open={trying} onOpenChange={setTrying} />}
      {canEdit && <Practice open={practising} onOpenChange={setPractising} />}
    </ContentSection>
  )
}

function Section({ title, desc, children }: { title: string; desc?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border-t pt-5.5">
      <div className="flex flex-col gap-0.5">
        <h3 className="font-semibold text-foreground">{title}</h3>
        {desc && <p className="text-muted-foreground">{desc}</p>}
      </div>
      {children}
    </section>
  )
}

function AiForm({ settings, canEdit }: { settings: AiSettings; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const { data: knowledge = [] } = useQuery(knowledgeQuery)
  const saved = draftOf(settings)

  const onSaved = (next: AiSettings) => queryClient.setQueryData(aiSettingsQuery.queryKey, next)
  const save = useMutation({
    mutationFn: (draft: Draft) => {
      // Empty fields are dropped so the prompt never says "Opening hours:" with nothing after it.
      const business = Object.fromEntries(Object.entries(draft.business).filter(([, v]) => v?.trim()))
      return updateAiSettings({ ...draft, business })
    },
    onSuccess: (next) => {
      onSaved(next)
      toast.success('Assistant settings saved')
    },
    onError: (err) => toast.error(err.message),
  })
  const form = useAppForm({
    defaultValues: saved,
    validators: { onChange: aiForm },
    onSubmit: async ({ value }) => {
      const next = await save.mutateAsync(value)
      form.reset(draftOf(next))
    },
  })
  const draft = useStore(form.store, (s) => s.values)
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => updateAiSettings({ enabled }),
    onSuccess: (next) => {
      onSaved(next)
      toast.success(next.enabled ? 'AI replies are on' : 'AI replies are off on every channel')
    },
    onError: (err) => toast.error(err.message),
  })
  const enabled = toggle.isPending ? Boolean(toggle.variables) : settings.enabled
  const customLanguage = !LANGUAGES.some((l) => l.value === draft.language)

  return (
    <div className="flex flex-col gap-5.5">
      <SettingsBox>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3.5">
          <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
            <span className="flex items-center gap-2 font-medium text-foreground">
              <span className={cn('size-2 rounded-full', enabled ? 'bg-success' : 'bg-muted-foreground/50')} />
              AI replies {enabled ? 'on' : 'off'}
            </span>
            <span className="text-muted-foreground">
              {enabled
                ? 'The assistant answers customers on channels where AI is switched on.'
                : 'The assistant stays quiet on every channel. Your team answers all chats.'}
            </span>
          </div>
          <Switch
            aria-label="AI replies"
            checked={enabled}
            disabled={!canEdit || toggle.isPending}
            onCheckedChange={(on) => toggle.mutate(on)}
          />
        </div>
        <div className="grid border-t sm:grid-cols-2">
          <Link
            to="/settings/knowledge"
            className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent sm:border-e"
          >
            <BookOpen className="size-4 text-muted-foreground" />
            <span className="flex-1">
              <span className="font-medium text-foreground">Knowledge</span>
              <span className="block text-muted-foreground">
                {knowledge.length
                  ? `${knowledge.filter((k) => k.enabled).length} ${knowledge.length === 1 ? 'source' : 'sources'} the AI answers from`
                  : 'Add FAQs and policies'}
              </span>
            </span>
          </Link>
          <Link
            to="/settings/ai-model"
            className="flex items-center gap-3 border-t px-4 py-3 transition-colors hover:bg-accent sm:border-t-0"
          >
            <Cpu className="size-4 text-muted-foreground" />
            <span className="flex-1">
              <span className="font-medium text-foreground">Models, keys & usage</span>
              <span className="block truncate text-muted-foreground">
                {settings.modelReady ? `${settings.provider} / ${settings.model}` : 'Not set up: choose a model'}
              </span>
            </span>
          </Link>
        </div>
      </SettingsBox>

      <form.AppForm>
        <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5.5">
          <Section title="Personality">
            <div className="grid gap-4 sm:grid-cols-2">
              <form.AppField name="assistantName">
                {(field) => (
                  <field.TextField
                    label="Name"
                    maxLength={40}
                    placeholder="e.g. Maya"
                    disabled={!canEdit}
                    description="Optional. Used when a customer asks who they are talking to."
                  />
                )}
              </form.AppField>
              <form.AppField name="language">
                {(field) => (
                  <field.SelectField
                    label="Reply language"
                    disabled={!canEdit}
                    options={
                      customLanguage ? [...LANGUAGES, { value: draft.language, label: draft.language }] : LANGUAGES
                    }
                    description="“Match the customer” also covers romanised Nepali and Hindi."
                  />
                )}
              </form.AppField>
            </div>
            <form.Field name="tone">
              {(field) => (
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-2 font-medium text-foreground">Tone</legend>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {AI_TONES.map((tone) => (
                      <label
                        key={tone}
                        className={cn(
                          'flex cursor-pointer flex-col gap-1.5 rounded-lg border px-3.5 py-3 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring/50',
                          field.state.value === tone ? 'border-primary bg-primary/5' : 'hover:bg-accent',
                          !canEdit && 'pointer-events-none opacity-60',
                        )}
                      >
                        <input
                          type="radio"
                          name="tone"
                          value={tone}
                          checked={field.state.value === tone}
                          disabled={!canEdit}
                          onChange={() => field.handleChange(tone)}
                          onBlur={field.handleBlur}
                          className="sr-only"
                        />
                        <span className="font-medium text-foreground">{TONES[tone].label}</span>
                        <span className="text-xs text-muted-foreground">“{TONES[tone].sample}”</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
            </form.Field>
          </Section>

          <Section
            title="Business details"
            desc="The assistant quotes these to customers. Leave out anything that does not apply."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              {BUSINESS.map((f) => (
                <form.AppField key={f.key} name={`business.${f.key}`}>
                  {(field) =>
                    f.long ? (
                      <field.TextareaField
                        label={f.label}
                        className="sm:col-span-2"
                        rows={2}
                        maxLength={f.key === 'payments' ? 1000 : 2000}
                        placeholder={f.placeholder}
                        disabled={!canEdit}
                      />
                    ) : (
                      <field.TextField
                        label={f.label}
                        maxLength={500}
                        placeholder={f.placeholder}
                        disabled={!canEdit}
                      />
                    )
                  }
                </form.AppField>
              ))}
            </div>
          </Section>

          <Section title="Rules" desc="Plain sentences work best. The assistant follows these on every reply.">
            <form.AppField name="instructions">
              {(field) => (
                <field.TextareaField
                  label="Instructions"
                  rows={4}
                  className="[&_textarea]:min-h-24"
                  maxLength={4000}
                  placeholder={
                    'Always mention free delivery on orders over NPR 5,000.\nSuggest a matching dupatta when someone orders a kurta.'
                  }
                  disabled={!canEdit}
                />
              )}
            </form.AppField>
            <form.AppField name="avoid">
              {(field) => (
                <field.TextareaField
                  label="Never do or discuss"
                  rows={3}
                  className="[&_textarea]:min-h-20"
                  maxLength={2000}
                  placeholder={'Discounts or bargaining\nCompetitor prices\nWholesale orders over 50 pieces'}
                  disabled={!canEdit}
                  description="If a customer asks about one of these, the assistant hands the chat to your team."
                />
              )}
            </form.AppField>
          </Section>

          {canEdit && dirty && (
            <div className="sticky bottom-0 z-10 -mx-4 flex items-center gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur md:-mx-10 md:px-10">
              <span className="flex-1 text-muted-foreground">You have unsaved changes</span>
              <Button type="button" variant="ghost" onClick={() => form.reset()}>
                Discard
              </Button>
              <form.SubmitButton>Save changes</form.SubmitButton>
            </div>
          )}
        </form>
      </form.AppForm>
    </div>
  )
}
