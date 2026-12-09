import {
  type AgentSummary,
  AI_SELLING_STYLES,
  AI_TONES,
  type AiSellingStyle,
  type AiSettings,
  type AiTone,
  type BusinessProfile,
  describeAdvance,
  formatMoney,
  type ShopExamples,
  shopExamples,
  updateAiSettingsBody,
} from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ChevronDown, Store } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { StepsEditor } from '@/components/agents/steps-editor'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { aiSettingsQuery, paymentSettingsQuery, updateAiSettings, workspaceQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { TryOnChats, useTrialRunning } from './trial'

const TONES: Record<AiTone, { label: string; sample: string }> = {
  friendly: { label: 'Friendly', sample: 'Hi! 😊 Yes, we have it in maroon. Want a photo?' },
  professional: { label: 'Professional', sample: 'Hello. Yes, it is available in maroon. Shall I send a photo?' },
  casual: { label: 'Casual', sample: 'Hey! Yep, got it in maroon 🔥 want to see it?' },
}

const SELLING_STYLES: Record<AiSellingStyle, { label: string; sample: string }> = {
  educational: { label: 'Educational', sample: 'Explains and compares; lets them decide' },
  balanced: { label: 'Balanced', sample: 'Answers, then offers to order when they’re keen' },
  promotional: { label: 'Promotional', sample: 'Suggests pairings and offers to order sooner' },
}

export const LANGUAGES = [
  { value: 'auto', label: 'Match the customer' },
  { value: 'English', label: 'English' },
  { value: 'Arabic', label: 'Arabic' },
  { value: 'Bengali', label: 'Bengali' },
  { value: 'Chinese', label: 'Chinese' },
  { value: 'French', label: 'French' },
  { value: 'German', label: 'German' },
  { value: 'Hindi', label: 'Hindi' },
  { value: 'Indonesian', label: 'Indonesian' },
  { value: 'Nepali', label: 'Nepali' },
  { value: 'Portuguese', label: 'Portuguese' },
  { value: 'Spanish', label: 'Spanish' },
  { value: 'Urdu', label: 'Urdu' },
]

/** The shop basics the owner types; their examples come from shopExamples, in the shop's own currency and city. */
export const BUSINESS: { key: keyof BusinessProfile & keyof ShopExamples; label: string; long?: boolean }[] = [
  { key: 'about', label: 'About the shop', long: true },
  { key: 'location', label: 'Location' },
  { key: 'hours', label: 'Shop opening hours' },
  { key: 'contact', label: 'Contact' },
  { key: 'delivery', label: 'Delivery areas and times', long: true },
  { key: 'payments', label: 'Payment', long: true },
  { key: 'returns', label: 'Returns and exchanges', long: true },
]

/** Sticky save bar at the bottom of an agent tab: always there, its buttons enabled once something changed. */
function SaveBar({ dirty, onDiscard, children }: { dirty: boolean; onDiscard: () => void; children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-4 flex items-center gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur md:-mx-7 md:px-7">
      <span className="flex-1 text-muted-foreground">{dirty ? 'You have unsaved changes' : 'All changes saved'}</span>
      <Button type="button" variant="ghost" disabled={!dirty} onClick={onDiscard}>
        Discard
      </Button>
      {children}
    </div>
  )
}

function Section({ title, desc, children }: { title: string; desc?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-0.5">
        <h3 className="font-semibold text-foreground">{title}</h3>
        {desc && <p className="text-muted-foreground">{desc}</p>}
      </div>
      {children}
    </section>
  )
}

const rules = updateAiSettingsBody.shape
const personalityForm = z.object({
  assistantName: rules.assistantName.unwrap(),
  tone: rules.tone.unwrap(),
  sellingStyle: rules.sellingStyle.unwrap(),
  saysItsAi: rules.saysItsAi.unwrap(),
  language: rules.language.unwrap(),
  steps: rules.steps.unwrap(),
  avoid: rules.avoid.unwrap(),
})
type PersonalityDraft = z.infer<typeof personalityForm>

const personalityOf = (s: AiSettings): PersonalityDraft => ({
  assistantName: s.assistantName,
  tone: s.tone,
  sellingStyle: s.sellingStyle,
  saysItsAi: s.saysItsAi,
  language: s.language,
  steps: s.steps,
  avoid: s.avoid,
})

/** How the AI talks (name, language, tone) and the rules it follows on every reply. */
export function Personality({ agent }: { agent: AgentSummary }) {
  const { data } = useQuery(aiSettingsQuery)
  if (!data) return <Skeleton className="h-96 max-w-3xl" />
  return <PersonalityForm settings={data} agent={agent} />
}

function PersonalityForm({ settings, agent }: { settings: AiSettings; agent: AgentSummary }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const saved = personalityOf(settings)
  const save = useMutation({
    mutationFn: updateAiSettings,
    onSuccess: (next) => {
      queryClient.setQueryData(aiSettingsQuery.queryKey, next)
      toast.success('Saved. The AI uses it from the next reply.')
    },
    onError: (err) => toast.error(err.message),
  })
  const form = useAppForm({
    defaultValues: saved,
    validators: { onChange: personalityForm },
    onSubmit: async ({ value }) => {
      const next = await save.mutateAsync(value)
      form.reset(personalityOf(next))
    },
  })
  const draft = useStore(form.store, (s) => s.values)
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  // While a new version is tried on some chats, its rules stay as they are (it's compared against them).
  const locked = useTrialRunning(agent.id)
  // "Try on some chats" tries changed rules alone; any other change is saved for all first.
  const onlyRules = dirty && JSON.stringify({ ...draft, steps: saved.steps }) === JSON.stringify(saved)
  const customLanguage = !LANGUAGES.some((l) => l.value === draft.language)

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex max-w-3xl flex-col gap-8">
        <Section title="How it talks">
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
                  description="“Match the customer” also follows mixes like Hinglish or romanised Nepali."
                />
              )}
            </form.AppField>
          </div>
          <form.AppField name="saysItsAi">
            {(field) => (
              <field.SwitchField
                label="Says it’s an AI"
                description="In its first message of each chat. The law in the EU and some other places."
                disabled={!canEdit}
              />
            )}
          </form.AppField>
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
          <form.Field name="sellingStyle">
            {(field) => (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 font-medium text-foreground">How it sells</legend>
                <div className="grid gap-2 sm:grid-cols-3">
                  {AI_SELLING_STYLES.map((style) => (
                    <label
                      key={style}
                      className={cn(
                        'flex cursor-pointer flex-col gap-1.5 rounded-lg border px-3.5 py-3 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring/50',
                        field.state.value === style ? 'border-primary bg-primary/5' : 'hover:bg-accent',
                        !canEdit && 'pointer-events-none opacity-60',
                      )}
                    >
                      <input
                        type="radio"
                        name="sellingStyle"
                        value={style}
                        checked={field.state.value === style}
                        disabled={!canEdit}
                        onChange={() => field.handleChange(style)}
                        onBlur={field.handleBlur}
                        className="sr-only"
                      />
                      <span className="font-medium text-foreground">{SELLING_STYLES[style].label}</span>
                      <span className="text-xs text-muted-foreground">{SELLING_STYLES[style].sample}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </form.Field>
        </Section>

        <Section
          title="How it works"
          desc={
            locked
              ? 'Finish trying the new version to change these.'
              : 'One line each. The AI follows these on every reply.'
          }
        >
          <form.Field name="steps">
            {(field) => (
              <StepsEditor
                label="Rule"
                numbered={false}
                addLabel="Add a rule"
                value={field.state.value}
                onChange={field.handleChange}
                placeholder="Suggest a matching belt when someone orders trousers."
                disabled={!canEdit || locked}
              />
            )}
          </form.Field>
          <form.AppField name="avoid">
            {(field) => (
              <field.MarkdownField
                label="Never do or discuss"
                minRows={3}
                placeholder={'Bargaining\nCompetitor prices\nWholesale orders over 50 pieces'}
                disabled={!canEdit}
                description="If a customer asks about one of these, the AI hands the chat to your team."
              />
            )}
          </form.AppField>
        </Section>

        {canEdit && (
          <SaveBar dirty={dirty} onDiscard={() => form.reset()}>
            <TryOnChats
              agent={agent}
              changes={onlyRules ? { steps: draft.steps } : null}
              disabled={locked}
              onStarted={() => form.reset()}
            />
            <form.SubmitButton disabled={!dirty}>Save for all</form.SubmitButton>
          </SaveBar>
        )}
      </form>
    </form.AppForm>
  )
}

const TYPED = BUSINESS.filter((f) => f.key !== 'payments')
const basicsForm = z.object(Object.fromEntries(TYPED.map((f) => [f.key, z.string().max(f.long ? 2000 : 500)])))

/**
 * What customers ask before they buy, as one folded card on the Knowledge tab. Payment methods and the delivery
 * charge are shown from where they're set up (Payments, Shop), so they're never typed twice.
 */
export function ShopBasics() {
  const { data } = useQuery(aiSettingsQuery)
  if (!data) return <Skeleton className="h-14 max-w-5xl rounded-[12px]" />
  return <ShopBasicsForm settings={data} />
}

function ShopBasicsForm({ settings }: { settings: AiSettings }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: workspace } = useQuery(workspaceQuery)
  const { data: payments } = useQuery(paymentSettingsQuery)
  const [open, setOpen] = useState(false)
  const saved = Object.fromEntries(TYPED.map((f) => [f.key, settings.business[f.key] ?? '']))
  const save = useMutation({
    mutationFn: (draft: Record<string, string>) => {
      // Empty fields are dropped so the AI is never told "Location:" with nothing after it.
      const typed = Object.fromEntries(Object.entries(draft).filter(([, v]) => v.trim()))
      const payment = settings.business.payments?.trim()
      return updateAiSettings({ business: { ...typed, ...(payment ? { payments: payment } : {}) } })
    },
    onSuccess: (next) => {
      queryClient.setQueryData(aiSettingsQuery.queryKey, next)
      toast.success('Shop basics saved')
    },
    onError: (err) => toast.error(err.message),
  })
  const form = useAppForm({
    defaultValues: saved,
    validators: { onChange: basicsForm },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value as Record<string, string>)
      form.reset(value)
    },
  })
  const draft = useStore(form.store, (s) => s.values)
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)

  const currency = workspace?.currency ?? ''
  const examples = shopExamples({ currency, timezone: workspace?.timezone })
  const methods = (payments?.methods ?? [])
    .filter((m) => m.enabled)
    .map((m) => (m.kind === 'cash' && m.advance ? `${m.name} (${describeAdvance(m.advance, currency)})` : m.name))
  const online = (payments?.providers ?? []).filter((p) => p.enabled).map((p) => p.provider)
  const paymentText = [...methods, ...(online.length ? [`online (${online.join(', ')})`] : [])].join(' · ')
  const fee = workspace?.deliveryFee ? formatMoney(workspace.deliveryFee, currency) : null
  const filled = TYPED.filter((f) => settings.business[f.key]?.trim()).length

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="group/basics max-w-5xl rounded-[12px] border">
      <CollapsibleTrigger className="flex w-full items-center gap-3 rounded-[12px] p-3.5 text-start hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground">
          <Store className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-medium text-foreground">Shop basics</span>
          <span className="truncate text-xs text-muted-foreground">
            Delivery, returns, location and contact · {filled} of {TYPED.length} filled in
          </span>
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[state=open]/basics:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="CollapsibleContent">
        <form.AppForm>
          <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-4 border-t p-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {TYPED.map((f) => (
                <form.AppField key={f.key} name={f.key}>
                  {(field) =>
                    f.long ? (
                      <field.TextareaField
                        label={f.label}
                        className="sm:col-span-2"
                        rows={2}
                        maxLength={2000}
                        placeholder={examples[f.key]}
                        disabled={!canEdit}
                        description={
                          f.key === 'delivery'
                            ? fee
                              ? `The usual charge, ${fee}, comes from Shop settings.`
                              : 'Set the usual delivery charge in Shop settings.'
                            : undefined
                        }
                      />
                    ) : (
                      <field.TextField
                        label={f.label}
                        maxLength={500}
                        placeholder={examples[f.key]}
                        disabled={!canEdit}
                      />
                    )
                  }
                </form.AppField>
              ))}
            </div>
            <div className="flex items-start justify-between gap-3 rounded-[10px] bg-muted/40 px-3.5 py-3">
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="font-medium text-foreground">Payment</span>
                <span className="text-muted-foreground">
                  {paymentText ||
                    settings.business.payments ||
                    'Not set up yet, so the AI says a teammate will share payment details.'}
                </span>
              </span>
              <Link to="/settings/payments" className="shrink-0 text-xs font-medium text-primary hover:underline">
                Edit in Payments
              </Link>
            </div>
            {canEdit && (
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" disabled={!dirty} onClick={() => form.reset()}>
                  Discard
                </Button>
                <form.SubmitButton disabled={!dirty}>Save</form.SubmitButton>
              </div>
            )}
          </form>
        </form.AppForm>
      </CollapsibleContent>
    </Collapsible>
  )
}
