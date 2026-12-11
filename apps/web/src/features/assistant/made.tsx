import type { MadeItem } from '@harbor/shared'
import type { UIMessage } from 'ai'
import { BookOpen, Bot, ChartColumn, ClipboardList, PanelTop, PenLine, Repeat } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item'
import { isToolPart } from './chat-parts'

const KIND: Record<MadeItem['kind'], { word: string; icon: typeof Bot }> = {
  agent: { word: 'Agent', icon: Bot },
  skill: { word: 'Skill', icon: PenLine },
  routine: { word: 'Routine', icon: Repeat },
  artifact: { word: 'Artifact', icon: ClipboardList },
  knowledge: { word: 'Knowledge', icon: BookOpen },
  report: { word: 'Report', icon: ChartColumn },
}

const isMade = (value: unknown): value is MadeItem =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as MadeItem).name === 'string' &&
  typeof (value as MadeItem).link === 'string' &&
  (value as MadeItem).kind in KIND

/** A page open-page made a link to, with what it shows. */
type Opened = { title: string; page: string; link: string }
const isOpened = (value: unknown): value is Opened =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Opened).title === 'string' &&
  typeof (value as Opened).page === 'string' &&
  typeof (value as Opened).link === 'string'

type Card = { name: string; word: string; icon: typeof Bot; link: string }

/**
 * What an approved change made or changed, once it ran (its own result, or each step of a plan), and the pages it
 * opened.
 */
function cardsIn(message: UIMessage): Card[] {
  const found = new Map<string, Card>()
  for (const part of message.parts) {
    if (!isToolPart(part) || part.state !== 'output-available') continue
    const output = part.output as { made?: unknown; steps?: { made?: unknown }[]; opened?: unknown } | undefined
    for (const item of [output?.made, ...(output?.steps ?? []).map((s) => s.made)])
      if (isMade(item))
        found.set(`${item.kind}:${item.link}:${item.name}`, { name: item.name, link: item.link, ...KIND[item.kind] })
    if (isOpened(output?.opened)) {
      const { title, page, link } = output.opened
      found.set(`page:${link}`, { name: title, word: page, icon: PanelTop, link })
    }
  }
  return [...found.values()]
}

/**
 * Agents, skills, routines, artifacts and knowledge the Assistant just saved, and pages it opened, each with Open to
 * its page.
 */
export function MadeCards({ message, onLink }: { message: UIMessage; onLink: (href: string) => void }) {
  const items = cardsIn(message)
  if (items.length === 0) return null
  return (
    <div className="flex flex-col gap-1.5">
      {items.map(({ name, word, icon: Icon, link }) => {
        return (
          <Item key={`${link}:${name}`} variant="outline" size="xs" aria-label={name}>
            <ItemMedia variant="icon">
              <Icon />
            </ItemMedia>
            <ItemContent>
              <ItemTitle className="text-[13px]">{name}</ItemTitle>
              <ItemDescription className="text-xs">{word}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button size="sm" variant="ghost" onClick={() => onLink(link)}>
                Open
              </Button>
            </ItemActions>
          </Item>
        )
      })}
    </div>
  )
}
