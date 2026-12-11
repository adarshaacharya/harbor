import type { UsageChannel } from '@harbor/shared'

// Slots of the series palette in theme.css.
const SLOTS = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `var(--series-${n})`)

/** Work that isn't any one channel or agent's: last in every stack, and quiet. */
export const OTHER_COLOR = 'color-mix(in oklab, var(--muted-foreground) 35%, transparent)'

/** Colours by rank (most spend first), for agents and models; past the palette everything is "Other". */
export const RANKED_COLORS = SLOTS.slice(0, 6)

/** Each channel keeps one colour on every range, close to its own brand where the palette allows. */
export const CHANNEL_COLOR: Record<UsageChannel, string> = {
  whatsapp: SLOTS[2] as string,
  instagram: SLOTS[5] as string,
  messenger: SLOTS[0] as string,
  email: SLOTS[3] as string,
  widget: SLOTS[4] as string,
  test: SLOTS[7] as string,
}
