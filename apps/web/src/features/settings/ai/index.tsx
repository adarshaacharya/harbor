import { AI_TONES, type AiSettings, type AiTone, type BusinessProfile, type UpdateAiSettingsBody } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { BookOpen, Cpu, MessageSquareText } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useAbility } from '@/hooks/use-ability'
import { aiSettingsQuery, knowledgeQuery, updateAiSettings } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection, SettingsBox } from '../components/content-section'
import { Playground } from './playground'

const TONES: Record<AiTone, { label: string; sample: string }> = {
  friendly: { label: 'Friendly', sample: 'Hi! 😊 Yes, we have it in maroon. Want a photo?' },
  professional: { label: 'Professional', sample: 'Hello. Yes, it is available in maroon. Shall I send a photo?' },
  casual: { label: 'Casual', sample: 'Hey! Yep, got it in maroon 🔥 want to see it?' },
}

const LANGUAGES = [
  { value: 'auto', label: 'Match the customer' },
  { value: 'English', label: 'English' },
  { value: 'Nepali', label: 'Nepali' },
  { value: 'Hindi', label: 'Hindi' },
]

const BUSINESS: { key: keyof BusinessProfile; label: string; placeholder: string; long?: boolean }[] = [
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
]

type Draft = Required<Omit<UpdateAiSettingsBody, 'enabled'>> & { business: BusinessProfile }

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

  return (
    <ContentSection
      title="AI assistant"
      desc="How your assistant talks to customers and what it knows about your shop. Changes apply to the next reply."
      action={
        canEdit && (
          <Button variant="outline" size="sm" onClick={() => setTrying(true)}>
            <MessageSquareText />
            Try it
          </Button>
        )
      }
    >
      {data ? <AiForm settings={data} canEdit={canEdit} /> : <Skeleton className="h-96" />}
      {canEdit && <Playground open={trying} onOpenChange={setTrying} />}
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
  const [draft, setDraft] = useState(() => draftOf(settings))
  const saved = draftOf(settings)
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }))
  const setBusiness = (key: keyof BusinessProfile, value: string) =>
    setDraft((d) => ({ ...d, business: { ...d.business, [key]: value } }))

  const onSaved = (next: AiSettings) => queryClient.setQueryData(aiSettingsQuery.queryKey, next)
  const save = useMutation({
    mutationFn: () => {
      // Empty fields are dropped so the prompt never says "Opening hours:" with nothing after it.
      const business = Object.fromEntries(Object.entries(draft.business).filter(([, v]) => v?.trim()))
      return updateAiSettings({ ...draft, business })
    },
    onSuccess: (next) => {
      onSaved(next)
      setDraft(draftOf(next))
      toast.success('Assistant settings saved')
    },
    onError: (err) => toast.error(err.message),
  })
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
              <span className="font-medium text-foreground">AI model</span>
              <span className="block truncate text-muted-foreground">
                {settings.provider
                  ? `${settings.provider} / ${settings.model}`
                  : `${settings.envModel} (from server setup)`}
              </span>
            </span>
          </Link>
        </div>
      </SettingsBox>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          save.mutate()
        }}
        className="flex flex-col gap-5.5"
      >
        <Section title="Personality">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="ai-name">Name</FieldLabel>
              <Input
                id="ai-name"
                maxLength={40}
                placeholder="e.g. Maya"
                disabled={!canEdit}
                value={draft.assistantName}
                onChange={(e) => set('assistantName', e.target.value)}
              />
              <FieldDescription>Optional. Used when a customer asks who they are talking to.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="ai-language">Reply language</FieldLabel>
              <Select value={draft.language} disabled={!canEdit} onValueChange={(v) => set('language', v)}>
                <SelectTrigger id="ai-language" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LANGUAGES.map((l) => (
                    <SelectItem key={l.value} value={l.value}>
                      {l.label}
                    </SelectItem>
                  ))}
                  {customLanguage && <SelectItem value={draft.language}>{draft.language}</SelectItem>}
                </SelectContent>
              </Select>
              <FieldDescription>“Match the customer” also covers romanised Nepali and Hindi.</FieldDescription>
            </Field>
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 font-medium text-foreground">Tone</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {AI_TONES.map((tone) => (
                <label
                  key={tone}
                  className={cn(
                    'flex cursor-pointer flex-col gap-1.5 rounded-lg border px-3.5 py-3 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring/50',
                    draft.tone === tone ? 'border-primary bg-primary/5' : 'hover:bg-accent',
                    !canEdit && 'pointer-events-none opacity-60',
                  )}
                >
                  <input
                    type="radio"
                    name="tone"
                    value={tone}
                    checked={draft.tone === tone}
                    disabled={!canEdit}
                    onChange={() => set('tone', tone)}
                    className="sr-only"
                  />
                  <span className="font-medium text-foreground">{TONES[tone].label}</span>
                  <span className="text-xs text-muted-foreground">“{TONES[tone].sample}”</span>
                </label>
              ))}
            </div>
          </fieldset>
        </Section>

        <Section
          title="Business details"
          desc="The assistant quotes these to customers. Leave out anything that does not apply."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            {BUSINESS.map((f) => (
              <Field key={f.key} className={cn(f.long && 'sm:col-span-2')}>
                <FieldLabel htmlFor={`ai-${f.key}`}>{f.label}</FieldLabel>
                {f.long ? (
                  <Textarea
                    id={`ai-${f.key}`}
                    rows={2}
                    maxLength={f.key === 'payments' ? 1000 : 2000}
                    placeholder={f.placeholder}
                    disabled={!canEdit}
                    value={draft.business[f.key] ?? ''}
                    onChange={(e) => setBusiness(f.key, e.target.value)}
                  />
                ) : (
                  <Input
                    id={`ai-${f.key}`}
                    maxLength={500}
                    placeholder={f.placeholder}
                    disabled={!canEdit}
                    value={draft.business[f.key] ?? ''}
                    onChange={(e) => setBusiness(f.key, e.target.value)}
                  />
                )}
              </Field>
            ))}
          </div>
        </Section>

        <Section title="Rules" desc="Plain sentences work best. The assistant follows these on every reply.">
          <Field>
            <FieldLabel htmlFor="ai-instructions">Instructions</FieldLabel>
            <Textarea
              id="ai-instructions"
              rows={4}
              className="min-h-24"
              maxLength={4000}
              placeholder={
                'Always mention free delivery on orders over NPR 5,000.\nSuggest a matching dupatta when someone orders a kurta.'
              }
              disabled={!canEdit}
              value={draft.instructions}
              onChange={(e) => set('instructions', e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="ai-avoid">Never do or discuss</FieldLabel>
            <Textarea
              id="ai-avoid"
              rows={3}
              className="min-h-20"
              maxLength={2000}
              placeholder={'Discounts or bargaining\nCompetitor prices\nWholesale orders over 50 pieces'}
              disabled={!canEdit}
              value={draft.avoid}
              onChange={(e) => set('avoid', e.target.value)}
            />
            <FieldDescription>
              If a customer asks about one of these, the assistant hands the chat to your team.
            </FieldDescription>
          </Field>
        </Section>

        {canEdit && dirty && (
          <div className="sticky bottom-0 z-10 -mx-4 flex items-center gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur md:-mx-10 md:px-10">
            <span className="flex-1 text-muted-foreground">You have unsaved changes</span>
            <Button type="button" variant="ghost" onClick={() => setDraft(saved)}>
              Discard
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Spinner data-icon="inline-start" />}
              Save changes
            </Button>
          </div>
        )}
      </form>
    </div>
  )
}
