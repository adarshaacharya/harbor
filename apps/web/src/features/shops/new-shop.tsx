import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Boxes, MessageCircle, Sparkles } from 'lucide-react'
import { motion } from 'motion/react'
import { useState } from 'react'
import { Logo } from '@/assets/logo'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { browserZone } from '@/features/settings/shop/timezone-picker'
import { createShop, shopsQuery } from '@/lib/api'
import { getShopId } from '@/lib/shop'
import { ShopMark } from './shop-mark'
import { useSwitchShop } from './use-switch-shop'

const ease = [0.22, 1, 0.36, 1] as const
const rise = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.6, ease } },
}

const FRESH_START = [
  { icon: MessageCircle, text: 'Its own channels and customers' },
  { icon: Boxes, text: 'Its own products, orders and payments' },
  { icon: Sparkles, text: 'Its own AI, set up from scratch' },
]

/**
 * Starting a shop: the welcome page before setup. Naming it creates it, empty, and opens its setup at the
 * shop step. People who already have a shop can go back to it.
 */
export function NewShop() {
  const queryClient = useQueryClient()
  const switchShop = useSwitchShop()
  const { data } = useQuery(shopsQuery)
  const [name, setName] = useState('')
  const shops = data?.shops ?? []
  const back = shops.find((s) => s.id === (data?.current ?? getShopId())) ?? shops[0]
  const create = useMutation({
    mutationFn: () => createShop({ name: name.trim(), timezone: browserZone() }),
    onSuccess: async (shop) => {
      await queryClient.invalidateQueries({ queryKey: shopsQuery.queryKey })
      await switchShop(shop.id, { setup: true })
    },
  })

  return (
    <div className="relative flex min-h-svh items-center justify-center overflow-hidden bg-background px-6 py-16">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(var(--border)_1px,transparent_1px)] [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_70%)] bg-size-[18px_18px]"
      />
      {back && (
        <Button
          variant="ghost"
          size="sm"
          className="absolute top-5 left-5 text-muted-foreground"
          onClick={() => void switchShop(back.id)}
        >
          <ArrowLeft data-icon="inline-start" />
          <ShopMark name={back.name} logo={back.logo} className="size-5" />
          Back to {back.name}
        </Button>
      )}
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
            {back ? 'Add a new shop.' : 'Let’s set up your shop.'}
          </motion.h1>
          <motion.p variants={rise} className="text-[15px] text-muted-foreground">
            {back ? 'It starts empty, separate from your other shops. ' : ''}About ten minutes.
          </motion.p>
        </div>

        {back && (
          <ul className="flex flex-col gap-3">
            {FRESH_START.map(({ icon: Icon, text }) => (
              <motion.li key={text} variants={rise} className="flex items-center gap-3 text-[15px]">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Icon className="size-4" />
                </span>
                {text}
              </motion.li>
            ))}
          </ul>
        )}

        <motion.form
          variants={rise}
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim()) create.mutate()
          }}
          className="flex flex-col gap-2"
        >
          <label htmlFor="new-shop-name" className="text-sm font-medium">
            What’s the shop called?
          </label>
          <div className="flex gap-2">
            <Input
              id="new-shop-name"
              autoFocus
              maxLength={80}
              placeholder="e.g. Pokhara Pashmina"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-11 text-[15px]"
            />
            <Button
              type="submit"
              size="lg"
              disabled={!name.trim() || create.isPending}
              className="h-11 shrink-0 px-5 text-[15px]"
            >
              Start
              <ArrowRight data-icon="inline-end" />
            </Button>
          </div>
          {create.error && <FieldError>{create.error.message}</FieldError>}
        </motion.form>
      </motion.div>
    </div>
  )
}
