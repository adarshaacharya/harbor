import type { UsageChannel } from '@harbor/shared'

// Slots of the dataviz categorical palette (neighbours checked for colour-blind readers in both themes).
const SLOTS = [
  'bg-[#2a78d6] dark:bg-[#3987e5]',
  'bg-[#eb6834] dark:bg-[#d95926]',
  'bg-[#1baf7a] dark:bg-[#199e70]',
  'bg-[#eda100] dark:bg-[#c98500]',
  'bg-[#7c5cd6] dark:bg-[#8b6ce0]',
  'bg-[#e87ba4] dark:bg-[#d55181]',
  'bg-[#008300]',
  'bg-[#5b6b7a] dark:bg-[#8696a5]',
] as const

/** Work that isn't any one channel or agent's: last in every stack, and quiet. */
export const OTHER_COLOR = 'bg-muted-foreground/35'

/** Colours by rank (most spend first), for agents and models; past the palette everything is "Other". */
export const RANKED_COLORS = SLOTS.slice(0, 6)

/** Each channel keeps one colour on every range, close to its own brand where the palette allows. */
export const CHANNEL_COLOR: Record<UsageChannel, string> = {
  whatsapp: SLOTS[2],
  instagram: SLOTS[5],
  messenger: SLOTS[0],
  email: SLOTS[3],
  widget: SLOTS[4],
  test: SLOTS[7],
}
