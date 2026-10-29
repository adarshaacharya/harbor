import { ArrowRight, MessageCircle, ShieldCheck, ShoppingBag } from 'lucide-react'
import { motion } from 'motion/react'
import { Logo } from '@/assets/logo'
import { Button } from '@/components/ui/button'

const ease = [0.22, 1, 0.36, 1] as const
const rise = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.6, ease } },
}

const PROMISES = [
  { icon: MessageCircle, text: 'Answers every chat, day and night' },
  { icon: ShoppingBag, text: 'Takes orders right in the chat' },
  { icon: ShieldCheck, text: 'Asks you before anything important' },
]

/** The first screen of setup: what's about to happen, before any form. */
export function Welcome({
  name,
  stepsLeft,
  onStart,
}: {
  /** The person's first name once signed in; unknown on a fresh install. */
  name?: string
  stepsLeft?: number
  onStart: () => void
}) {
  const returning = Boolean(name)
  return (
    <div className="relative flex min-h-svh items-center justify-center overflow-hidden bg-background px-6 py-16">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(var(--border)_1px,transparent_1px)] [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_70%)] bg-size-[18px_18px]"
      />
      <motion.div
        initial="hidden"
        animate="show"
        transition={{ staggerChildren: 0.09, delayChildren: 0.05 }}
        className="relative flex w-full max-w-md flex-col gap-8"
      >
        <motion.div variants={rise}>
          <Logo className="size-11 rounded-xl [&_svg]:size-5.5" />
        </motion.div>

        <div className="flex flex-col gap-3">
          <motion.h1 variants={rise} className="text-[2.25rem] leading-[1.1] font-semibold tracking-tight text-balance">
            {returning ? `Welcome back, ${name}.` : 'Let’s set up your shop’s AI team.'}
          </motion.h1>
          <motion.p variants={rise} className="text-[15px] text-muted-foreground">
            {returning
              ? `${stepsLeft} ${stepsLeft === 1 ? 'step' : 'steps'} left. Pick up where you left off.`
              : 'About ten minutes. You can change everything later.'}
          </motion.p>
        </div>

        {!returning && (
          <ul className="flex flex-col gap-3">
            {PROMISES.map(({ icon: Icon, text }) => (
              <motion.li key={text} variants={rise} className="flex items-center gap-3 text-[15px]">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Icon className="size-4" />
                </span>
                {text}
              </motion.li>
            ))}
          </ul>
        )}

        <motion.div variants={rise}>
          <Button size="lg" autoFocus onClick={onStart} className="h-11 px-5 text-[15px]">
            {returning ? 'Continue' : 'Get started'}
            <ArrowRight data-icon="inline-end" />
          </Button>
        </motion.div>
      </motion.div>
    </div>
  )
}
