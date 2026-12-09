import type { WorkspaceSettings } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ArrowRight, Check, ExternalLink } from 'lucide-react'
import { motion } from 'motion/react'
import { Logo } from '@/assets/logo'
import { Button } from '@/components/ui/button'
import { inboxesQuery, productsQuery, teamQuery } from '@/lib/api'

const ease = [0.22, 1, 0.36, 1] as const
const rise = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.6, ease } },
}

/** Triple Whale's kickoff: the owner's agent takes a first look at the shop, typed for the owner to send. */
const KICKOFF =
  'Give me a first look at my shop: what sells, what is missing (products without photos, stock or prices), which skills or settings to set up first, and the three things to do this week.'

const serverOrigin = () => (import.meta.env.DEV ? 'http://localhost:3000' : window.location.origin)

/** The end of setup: the shop's mark settles in, what's ready ticks in one by one, then the inbox. */
export function Finish({ workspace }: { workspace: WorkspaceSettings }) {
  const navigate = useNavigate()
  const { data: products = [] } = useQuery(productsQuery)
  const { data: inboxes = [] } = useQuery(inboxesQuery)
  const { data: team = [] } = useQuery(teamQuery)
  const channels = inboxes.filter((i) => !i.config.disconnectedAt)
  const widget = channels.find((i) => i.channel === 'widget')
  const ready = [
    `${products.length} ${products.length === 1 ? 'product' : 'products'} to sell`,
    channels.map((c) => c.name).join(', ') || 'Your channels',
    team.length > 1 ? `${team.length} people on the team` : 'You, with the AI',
  ]

  return (
    <div className="relative flex min-h-svh items-center justify-center overflow-hidden bg-background px-6 py-16">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(var(--border)_1px,transparent_1px)] [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_70%)] bg-size-[18px_18px]"
      />
      <motion.div
        initial="hidden"
        animate="show"
        transition={{ staggerChildren: 0.12, delayChildren: 0.45 }}
        className="relative flex w-full max-w-md flex-col items-center gap-8 text-center"
      >
        {/* The shop's mark, with one ring that spreads out as it lands. */}
        <div className="relative">
          <motion.span
            aria-hidden="true"
            className="absolute inset-0 rounded-2xl ring-2 ring-primary/40"
            initial={{ opacity: 0.8, scale: 1 }}
            animate={{ opacity: 0, scale: 1.6 }}
            transition={{ duration: 1.1, delay: 0.3, ease: 'easeOut' }}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: 'spring', stiffness: 260, damping: 18 }}
          >
            {workspace.logo ? (
              <img src={workspace.logo} alt="" className="size-20 rounded-2xl border object-cover shadow-sm" />
            ) : (
              <Logo className="size-20 rounded-2xl [&_svg]:size-9" />
            )}
          </motion.div>
        </div>

        <div className="flex flex-col gap-3">
          <motion.h1 variants={rise} className="text-[2.25rem] leading-[1.1] font-semibold tracking-tight text-balance">
            {workspace.name} is live.
          </motion.h1>
          <motion.p variants={rise} className="text-[15px] text-muted-foreground text-pretty">
            Your AI is answering customers now. Orders it takes wait for your OK.
          </motion.p>
        </div>

        <ul className="flex w-full flex-col gap-2 text-start">
          {ready.map((line) => (
            <motion.li
              key={line}
              variants={rise}
              className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3 text-[15px]"
            >
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <Check className="size-3" strokeWidth={3} />
              </span>
              <span className="truncate">{line}</span>
            </motion.li>
          ))}
        </ul>

        <motion.div variants={rise} className="flex flex-wrap justify-center gap-2">
          <Button
            size="lg"
            autoFocus
            className="h-11 px-5 text-[15px]"
            onClick={() => void navigate({ to: '/inbox', replace: true })}
          >
            Open inbox
            <ArrowRight data-icon="inline-end" />
          </Button>
          <Button
            size="lg"
            variant="outline"
            className="h-11 px-5 text-[15px]"
            onClick={() => void navigate({ to: '/assistant', search: { draft: KICKOFF }, replace: true })}
          >
            Get a first look
          </Button>
          {widget && (
            <Button size="lg" variant="outline" className="h-11 px-5 text-[15px]" asChild>
              <a
                href={`${serverOrigin()}/widget-demo?key=${widget.externalAccountId}`}
                target="_blank"
                rel="noreferrer"
              >
                Chat with it yourself
                <ExternalLink data-icon="inline-end" />
              </a>
            </Button>
          )}
        </motion.div>
      </motion.div>
    </div>
  )
}
