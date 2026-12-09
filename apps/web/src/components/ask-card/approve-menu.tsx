import { AGENT_ALLOW_DAYS, type AllowChoice, type AllowOptions } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useAbility } from '@/hooks/use-ability'
import { agentsQuery } from '@/lib/api'

/** The agent’s name as the team page shows it ("Shop assistant"), for "Always for …". */
function useAgentName(key: string | undefined) {
  const { data: agents = [] } = useQuery({ ...agentsQuery, enabled: Boolean(key) })
  if (!key) return null
  return agents.find((a) => a.id === key)?.name ?? (key === 'assistant' ? 'the assistant' : key)
}

/**
 * Approve, with a menu for a wider yes when the ask can carry one: this chat for 2 hours, or the agent that asked
 * for 7, 30 or 90 days (owners and admins only). Money and high risk get the plain button: once, every time.
 */
export function ApproveMenu({
  label = 'Approve',
  allow,
  disabled,
  onApprove,
}: {
  label?: string
  allow: AllowOptions
  disabled?: boolean
  onApprove: (allow?: AllowChoice) => void
}) {
  const canWiden = useAbility().can('update', 'Workspace')
  const agent = useAgentName(allow?.agent)
  const approve = (
    <Button
      size="sm"
      disabled={disabled}
      onClick={() => onApprove()}
      className={allow && canWiden ? 'rounded-r-none' : ''}
    >
      {label}
    </Button>
  )
  if (!allow || !canWiden) return approve
  return (
    <div className="flex">
      {approve}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="sm"
            disabled={disabled}
            aria-label="Approve for longer"
            className="rounded-l-none border-l border-primary-foreground/20 px-1.5"
          >
            <ChevronDown className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuItem onSelect={() => onApprove()}>
            <Choice title="Once" detail="Just this one" />
          </DropdownMenuItem>
          {allow.chat && (
            <DropdownMenuItem onSelect={() => onApprove({ scope: 'chat' })}>
              <Choice title="For this chat" detail="Like this for the next 2 hours" />
            </DropdownMenuItem>
          )}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Choice title={`Always for ${agent}`} detail="Until a date; shown in AI permissions" />
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                Stop asking for
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {AGENT_ALLOW_DAYS.map((days) => (
                <DropdownMenuItem key={days} onSelect={() => onApprove({ scope: 'agent', days })}>
                  {days} days
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

function Choice({ title, detail }: { title: string; detail: string }) {
  return (
    <span className="flex flex-col">
      <span>{title}</span>
      <span className="text-xs text-muted-foreground">{detail}</span>
    </span>
  )
}
