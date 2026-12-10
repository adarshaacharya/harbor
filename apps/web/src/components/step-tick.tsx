import { Check } from 'lucide-react'
import { motion } from 'motion/react'
import { cn } from '@/lib/utils'

/**
 * A setup step's mark: an empty ring ahead, a coral dot where you are, a quiet check when done. The check pops in
 * when a step completes (Linear's checklist), so finishing one is felt, not just shown.
 */
export function StepTick({ state }: { state: 'done' | 'current' | 'later' }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-4.5 shrink-0 items-center justify-center rounded-full transition-colors duration-300',
        state === 'done' && 'bg-foreground/8 text-foreground',
        state === 'current' && 'border-[1.5px] border-primary',
        state === 'later' && 'border-[1.5px] border-input',
      )}
    >
      {state === 'done' && (
        <motion.span
          initial={{ scale: 0.3, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 520, damping: 22 }}
          className="flex"
        >
          <Check className="size-2.5" strokeWidth={3} />
        </motion.span>
      )}
      {state === 'current' && <span className="size-1.5 rounded-full bg-primary" />}
    </span>
  )
}
