import type { MadeItem } from '@harbor/shared'
import type { UIMessage } from 'ai'
import { BookOpen, Bot, ClipboardList, PenLine, Repeat } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item'
import { isToolPart } from './chat-parts'

const KIND: Record<MadeItem['kind'], { word: string; icon: typeof Bot }> = {
  agent: { word: 'Agent', icon: Bot },
  skill: { word: 'Skill', icon: PenLine },
  routine: { word: 'Routine', icon: Repeat },
  artifact: { word: 'Artifact', icon: ClipboardList },
  knowledge: { word: 'Knowledge', icon: BookOpen },
}

const isMade = (value: unknown): value is MadeItem =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as MadeItem).name === 'string' &&
  typeof (value as MadeItem).link === 'string' &&
  (value as MadeItem).kind in KIND

/** What an approved change made or changed, once it ran: its own result, or each step of a plan. */
function madeIn(message: UIMessage): MadeItem[] {
  const found = new Map<string, MadeItem>()
  for (const part of message.parts) {
    if (!isToolPart(part) || part.state !== 'output-available') continue
    const output = part.output as { made?: unknown; steps?: { made?: unknown }[] } | undefined
    for (const item of [output?.made, ...(output?.steps ?? []).map((s) => s.made)])
      if (isMade(item)) found.set(`${item.kind}:${item.link}:${item.name}`, item)
  }
  return [...found.values()]
}

/** Agents, skills, routines, artifacts and knowledge the Assistant just saved, each with Open to its page. */
export function MadeCards({ message, onLink }: { message: UIMessage; onLink: (href: string) => void }) {
  const items = madeIn(message)
  if (items.length === 0) return null
  return (
    <div className="flex flex-col gap-1.5">
      {items.map((item) => {
        const { word, icon: Icon } = KIND[item.kind]
        return (
          <Item key={`${item.kind}:${item.link}:${item.name}`} variant="outline" size="xs" aria-label={item.name}>
            <ItemMedia variant="icon">
              <Icon />
            </ItemMedia>
            <ItemContent>
              <ItemTitle className="text-[13px]">{item.name}</ItemTitle>
              <ItemDescription className="text-xs">{word}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button size="sm" variant="ghost" onClick={() => onLink(item.link)}>
                Open
              </Button>
            </ItemActions>
          </Item>
        )
      })}
    </div>
  )
}
