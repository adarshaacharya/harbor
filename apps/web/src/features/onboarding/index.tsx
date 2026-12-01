import { ONBOARDING_STEPS, type OnboardingStatus, type OnboardingStep, type WorkspaceSettings } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, LogOut } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Logo } from '@/assets/logo'
import { SignOutDialog } from '@/components/sign-out-dialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Field, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { LANGUAGES } from '@/features/agents/ai-profile'
import { PlaygroundChat } from '@/features/agents/playground'
import { ChannelList } from '@/features/settings/channels'
import {
  aiSettingsQuery,
  completeOnboarding,
  inboxesQuery,
  onboardingQuery,
  productsQuery,
  shopsQuery,
  teamQuery,
  updateAiSettings,
  workspaceQuery,
} from '@/lib/api'
import { authClient } from '@/lib/auth-client'
import { cn } from '@/lib/utils'
import { useSwitchShop } from '../shops/use-switch-shop'
import { Finish } from './finish'
import { InstallNote } from './install-note'
import { ChannelPreview } from './preview'
import { StepLayout, type StepProps } from './step-layout'
import { AiStep } from './steps/ai'
import { ProductsStep } from './steps/products'
import { SellingStep } from './steps/selling'
import { ShopStep } from './steps/shop'
import { TailorStep } from './steps/tailor'
import { TeamStep } from './steps/team'
import { type OwnerProof, PLACEHOLDER_SHOP, YouStep } from './steps/you'
import { Welcome } from './welcome'

const slide = {
  enter: (dir: number) => ({ opacity: 0, x: dir * 24 }),
  center: { opacity: 1, x: 0, transition: { duration: 0.32, ease: [0.22, 1, 0.36, 1] as const } },
  exit: (dir: number) => ({ opacity: 0, x: dir * -16, transition: { duration: 0.14, ease: 'easeIn' as const } }),
}

/** Before an account exists nothing is done yet. */
const FRESH: OnboardingStatus = {
  done: Object.fromEntries(ONBOARDING_STEPS.map((s) => [s, false])) as OnboardingStatus['done'],
  completed: false,
}

/** Setup in four parts, so ten steps read as a short path; only the part you're in shows its steps. */
const PHASES: { title: string; steps: OnboardingStep[] }[] = [
  { title: 'Your shop', steps: ['you', 'shop', 'selling'] },
  { title: 'Set up selling', steps: ['ai', 'products', 'channel'] },
  { title: 'Make it yours', steps: ['try', 'tailor', 'team'] },
  { title: 'Go live', steps: ['live'] },
]

const TITLES: Record<OnboardingStep, string> = {
  you: 'You',
  shop: 'Your shop',
  selling: 'How you sell',
  ai: 'Connect AI',
  products: 'Products',
  channel: 'Channel',
  try: 'Try it',
  tailor: 'Tailor',
  team: 'Team',
  live: 'Go live',
}

/**
 * First-run setup for a new shop, one step at a time on its own page. Every step must be done before the
 * inbox opens; each counts as done when its data exists, so work done in Settings counts too.
 */
export function Onboarding({
  step: asked,
  onStep,
  fresh,
  owner,
  onAccount,
}: {
  step?: OnboardingStep
  onStep: (s: OnboardingStep) => void
  /** A fresh install with no account yet: only the first step is open, and it creates the owner. */
  fresh: boolean
  /** On a fresh install: how the owner account is claimed, and the code from the setup link if that is how. */
  owner?: OwnerProof
  onAccount: () => void
}) {
  const queryClient = useQueryClient()
  const { data: status = fresh ? FRESH : undefined } = useQuery({ ...onboardingQuery, enabled: !fresh })
  const { data: ai } = useQuery({ ...aiSettingsQuery, enabled: !fresh })
  const { data: workspace } = useQuery({ ...workspaceQuery, enabled: !fresh })
  const { data: shopList } = useQuery({ ...shopsQuery, enabled: !fresh })
  const switchShop = useSwitchShop()
  const [signingOut, setSigningOut] = useState(false)
  // The welcome screen opens setup, unless a link or reload already points at a step.
  const [intro, setIntro] = useState(!asked)
  const [finished, setFinished] = useState(false)
  const { data: session } = authClient.useSession()
  const previous = useRef<number | null>(null)

  // Saving a model in "Another provider" changes AI settings outside this page's own calls.
  useEffect(() => {
    if (ai) void queryClient.invalidateQueries({ queryKey: onboardingQuery.queryKey })
  }, [ai, queryClient])

  if (!status || (!fresh && (!ai || !workspace))) return <Skeleton className="m-8 h-96 rounded-xl" />

  // Another shop of theirs: the account exists already, so "You" isn't a step, and they can go back to it.
  const other = shopList?.shops.find((s) => s.id !== shopList.current)
  const steps: readonly OnboardingStep[] = other ? ONBOARDING_STEPS.filter((s) => s !== 'you') : ONBOARDING_STEPS
  // The furthest step open: the first one not done yet. Steps after it wait.
  const firstOpen = steps.find((s) => !status.done[s]) ?? 'live'
  const reachable = (s: OnboardingStep) => steps.indexOf(s) <= steps.indexOf(firstOpen)
  const step = asked && steps.includes(asked) && reachable(asked) ? asked : firstOpen
  const index = steps.indexOf(step)
  const go = (s: OnboardingStep | undefined) => s && onStep(s)
  const props: StepProps = {
    onNext: () => go(steps[index + 1]),
    onBack: index > 0 ? () => go(steps[index - 1]) : undefined,
  }
  const doneCount = steps.filter((s) => status.done[s]).length
  // Forward slides in from the right, back from the left.
  const direction = previous.current === null || index >= previous.current ? 1 : -1
  previous.current = index

  if (finished && workspace) return <Finish workspace={workspace} />
  if (intro) {
    return (
      <Welcome
        name={fresh ? undefined : session?.user.name.split(' ')[0]}
        stepsLeft={steps.length - doneCount}
        onStart={() => setIntro(false)}
      />
    )
  }

  return (
    <div className="flex h-svh flex-col bg-background md:flex-row">
      {/* Phone: name, step and a thin progress line. */}
      <header className="flex flex-col gap-2.5 border-b px-4 pt-3 pb-0 md:hidden">
        <div className="flex items-center gap-2">
          <ShopBadge workspace={workspace} />
          <span className="ms-auto text-sm text-muted-foreground tabular-nums">
            {PHASES.find((p) => p.steps.includes(step))?.title} · {index + 1} of {steps.length}
          </span>
        </div>
        <div className="-mx-4 h-0.5 bg-border">
          <div
            className="h-full bg-primary transition-[width] duration-500 ease-out"
            style={{ width: `${((index + 1) / steps.length) * 100}%` }}
          />
        </div>
      </header>

      <nav
        aria-label="Setup steps"
        className="hidden w-64 shrink-0 flex-col gap-8 border-e bg-sidebar px-4 py-6 md:flex lg:w-72 lg:px-6"
      >
        <div className="flex items-center gap-2.5 px-2">
          <ShopBadge workspace={workspace} />
        </div>
        <ol className="flex flex-col gap-1">
          {PHASES.map((phase) => {
            const inPhase = phase.steps.filter((s) => steps.includes(s))
            if (inPhase.length === 0) return null
            const current = inPhase.includes(step)
            const done = inPhase.every((s) => status.done[s])
            const open = inPhase.some(reachable)
            const single = inPhase.length === 1
            return (
              <li key={phase.title} className="flex flex-col">
                <button
                  type="button"
                  disabled={!open}
                  aria-current={current && single ? 'step' : undefined}
                  onClick={() => onStep(inPhase.find((s) => !status.done[s] && reachable(s)) ?? inPhase[0] ?? step)}
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-start text-sm transition-colors',
                    current ? 'font-semibold text-foreground' : 'text-sidebar-foreground',
                    open && !current && 'hover:bg-sidebar-accent/60',
                    !open && 'cursor-default text-faint-foreground',
                    current && single && 'bg-sidebar-accent',
                    'focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
                  )}
                >
                  <StepMark state={done ? 'done' : current ? 'current' : 'later'} />
                  {phase.title}
                  {!single && (
                    <span className="ms-auto text-xs font-normal text-muted-foreground tabular-nums">
                      {inPhase.filter((s) => status.done[s]).length}/{inPhase.length}
                    </span>
                  )}
                </button>
                {current && !single && (
                  <ol className="ms-[1.0625rem] flex flex-col border-s ps-3 pt-0.5 pb-1">
                    {inPhase.map((s) => (
                      <li key={s}>
                        <button
                          type="button"
                          disabled={!reachable(s)}
                          aria-current={s === step ? 'step' : undefined}
                          onClick={() => onStep(s)}
                          className={cn(
                            'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-[13px] transition-colors',
                            s === step
                              ? 'bg-sidebar-accent font-medium text-foreground'
                              : 'text-muted-foreground hover:text-foreground',
                            !reachable(s) && 'cursor-default text-faint-foreground hover:text-faint-foreground',
                            'focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
                          )}
                        >
                          {TITLES[s]}
                          {status.done[s] && s !== step && <Check className="ms-auto size-3.5 text-muted-foreground" />}
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            )
          })}
        </ol>
        <div className="mt-auto flex flex-col gap-3 px-2">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs text-muted-foreground tabular-nums">
              {doneCount} of {steps.length} done
            </span>
            <div className="h-1 overflow-hidden rounded-full bg-border">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out"
                style={{ width: `${(doneCount / steps.length) * 100}%` }}
              />
            </div>
          </div>
          {other && (
            <button
              type="button"
              onClick={() => void switchShop(other.id)}
              className="inline-flex items-center gap-1.5 self-start text-xs text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" />
              Back to {other.name}
            </button>
          )}
          {!fresh && !other && (
            <button
              type="button"
              onClick={() => setSigningOut(true)}
              className="inline-flex items-center gap-1.5 self-start text-xs text-muted-foreground hover:text-foreground"
            >
              <LogOut className="size-3.5" />
              Sign out
            </button>
          )}
        </div>
      </nav>

      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <AnimatePresence mode="wait" initial={false} custom={direction}>
          <motion.div
            key={step}
            custom={direction}
            variants={slide}
            initial="enter"
            animate="center"
            exit="exit"
            className="flex min-h-0 flex-1 flex-col"
          >
            {step === 'you' && (
              <YouStep
                key={fresh ? 'new' : 'you'}
                fresh={fresh}
                owner={owner}
                {...props}
                onNext={fresh ? onAccount : props.onNext}
              />
            )}
            {ai && workspace && step === 'shop' && <ShopStep key="shop" workspace={workspace} ai={ai} {...props} />}
            {ai && workspace && step === 'selling' && (
              <SellingStep key="selling" ai={ai} workspace={workspace} {...props} />
            )}
            {ai && workspace && step === 'ai' && <AiStep key="ai" ai={ai} done={status.done.ai} {...props} />}
            {ai && workspace && step === 'products' && (
              <ProductsStep key="products" currency={workspace.currency} {...props} />
            )}
            {step === 'channel' && <ChannelStep done={status.done.channel} {...props} />}
            {ai && workspace && step === 'try' && <TryStep done={status.done.try} language={ai.language} {...props} />}
            {step === 'tailor' && <TailorStep key="tailor" {...props} />}
            {step === 'team' && <TeamStep {...props} />}
            {step === 'live' && (
              <LiveStep
                {...props}
                onDone={() => setFinished(true)}
                ready={steps.every((s) => s === 'live' || status.done[s])}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </main>
      <SignOutDialog open={signingOut} onOpenChange={setSigningOut} />
    </div>
  )
}

/** A part's state in the setup list: a quiet check when done, a coral dot where you are, an empty ring ahead. */
function StepMark({ state }: { state: 'done' | 'current' | 'later' }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-4.5 shrink-0 items-center justify-center rounded-full',
        state === 'done' && 'bg-foreground/8 text-foreground',
        state === 'current' && 'border-[1.5px] border-primary',
        state === 'later' && 'border-[1.5px] border-input',
      )}
    >
      {state === 'done' && <Check className="size-2.5" strokeWidth={3} />}
      {state === 'current' && <span className="size-1.5 rounded-full bg-primary" />}
    </span>
  )
}

/** The shop's logo and name once it has them, so setup feels like their shop from the first step. */
function ShopBadge({ workspace }: { workspace?: WorkspaceSettings }) {
  const named = workspace && workspace.name !== PLACEHOLDER_SHOP
  return (
    <>
      {workspace?.logo ? (
        <img src={workspace.logo} alt="" className="size-7 shrink-0 rounded-lg border object-cover" />
      ) : (
        <Logo className="size-7 shrink-0 rounded-lg [&_svg]:size-3.5" />
      )}
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-sm font-semibold">{named ? workspace.name : 'Your inbox'}</span>
        <span className="text-xs text-muted-foreground">Setup</span>
      </span>
    </>
  )
}

function ChannelStep({ done, onNext, onBack }: StepProps & { done: boolean }) {
  const { data: inboxes = [] } = useQuery(inboxesQuery)
  return (
    <StepLayout
      title="Connect a channel"
      desc="Where customers message you. Website chat takes a minute."
      onBack={onBack}
      next={{ onClick: onNext, disabled: !done, hint: done ? undefined : 'Connect at least one' }}
      preview={<ChannelPreview inboxes={inboxes} />}
    >
      <InstallNote about={['address', 'meta']} />
      <ChannelList quickFirst />
    </StepLayout>
  )
}

function TryStep({ done, language, onNext, onBack }: StepProps & { done: boolean; language: string }) {
  const queryClient = useQueryClient()
  const setLanguage = useMutation({
    mutationFn: (next: string) => updateAiSettings({ language: next }),
    onSuccess: (saved) => queryClient.setQueryData(aiSettingsQuery.queryKey, saved),
    onError: (err) => toast.error(err.message),
  })
  return (
    <StepLayout
      title="Try your AI"
      desc="Write as a customer would. It answers from your products and shop details. Nothing is sent."
      onBack={onBack}
      next={{ onClick: onNext, disabled: !done, hint: done ? undefined : 'Send one message first' }}
    >
      <Field orientation="horizontal" className="w-auto">
        <FieldLabel htmlFor="reply-language" className="shrink-0">
          AI replies in
        </FieldLabel>
        <Select value={setLanguage.variables ?? language} onValueChange={(v) => setLanguage.mutate(v)}>
          <SelectTrigger id="reply-language" className="w-52">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LANGUAGES.map((l) => (
              <SelectItem key={l.value} value={l.value}>
                {l.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <div className="flex h-[min(30rem,60svh)] flex-col overflow-hidden rounded-xl border">
        <PlaygroundChat onReply={() => void queryClient.invalidateQueries({ queryKey: onboardingQuery.queryKey })} />
      </div>
    </StepLayout>
  )
}

function LiveStep({ ready, onBack, onDone }: StepProps & { ready: boolean; onDone: () => void }) {
  const queryClient = useQueryClient()
  const { data: products = [] } = useQuery(productsQuery)
  const { data: inboxes = [] } = useQuery(inboxesQuery)
  const { data: ai } = useQuery(aiSettingsQuery)
  const finish = useMutation({
    mutationFn: completeOnboarding,
    onSuccess: async (status) => {
      queryClient.setQueryData(onboardingQuery.queryKey, status)
      await queryClient.invalidateQueries({ queryKey: aiSettingsQuery.queryKey })
      onDone()
    },
  })
  const { data: team = [] } = useQuery(teamQuery)
  const { data: workspace } = useQuery(workspaceQuery)
  const channels = inboxes.filter((i) => !i.config.disconnectedAt).map((i) => i.name)
  const rows = [
    { label: 'Shop', value: [workspace?.name, ai?.business.category].filter(Boolean).join(' · ') },
    { label: 'AI', value: ai?.model ?? '' },
    { label: 'Products', value: `${products.length} ${products.length === 1 ? 'product' : 'products'}` },
    { label: 'Channels', value: channels.join(', ') },
    { label: 'Team', value: team.length > 1 ? `${team.length} people` : 'Just you' },
  ]

  return (
    <StepLayout
      title="You’re ready"
      desc="Turn on AI replies and it starts answering customers. You can switch it off any time."
      onBack={onBack}
      next={{
        label: 'Turn on AI replies',
        pending: finish.isPending,
        disabled: !ready,
        onClick: () => finish.mutate(),
      }}
    >
      <InstallNote about={['worker']} />
      <dl className="overflow-hidden rounded-xl border">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center gap-3 border-b px-4 py-3 last:border-b-0">
            <dt className="w-24 shrink-0 text-sm text-muted-foreground">{r.label}</dt>
            <dd className="min-w-0 flex-1 truncate font-medium">{r.value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-muted-foreground">
        Orders the AI takes wait for your OK, and it hands a chat to your team when it should.
      </p>
      {finish.error && (
        <Alert variant="destructive">
          <AlertDescription>{finish.error.message}</AlertDescription>
        </Alert>
      )}
    </StepLayout>
  )
}
