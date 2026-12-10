import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { BookOpen, Check, LogOut, Monitor, Moon, Settings, Sun } from 'lucide-react'
import { SignOutDialog } from '@/components/sign-out-dialog'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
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
import { useTheme } from '@/context/theme-provider'
import { useCurrentUser } from '@/hooks/use-current-user'
import useDialogState from '@/hooks/use-dialog-state'
import { setMyStatus, usersQuery } from '@/lib/api'
import { DOCS_URL } from '@/lib/links'
import { cn } from '@/lib/utils'

const themes = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
] as const

/** The signed-in person's avatar, opening theme, settings and sign out. */
export function UserMenu({ side = 'right' }: { side?: 'right' | 'bottom' }) {
  const user = useCurrentUser()
  const { theme, setTheme } = useTheme()
  const [open, setOpen] = useDialogState()
  const queryClient = useQueryClient()
  const { data: team = [] } = useQuery(usersQuery)
  const status = team.find((m) => m.id === user?.id)?.status ?? 'online'
  const changeStatus = useMutation({
    mutationFn: setMyStatus,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: usersQuery.queryKey }),
  })
  const shown = changeStatus.isPending ? changeStatus.variables : status
  if (!user) return null

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Account: ${user.name}`}
          className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="relative flex">
            <Avatar className="size-7.5">
              <AvatarImage src={user.avatar} alt="" />
              <AvatarFallback className="bg-primary/12 text-[11px] font-semibold text-primary">
                {user.initials}
              </AvatarFallback>
            </Avatar>
            <span
              className={cn(
                'absolute -end-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-sidebar',
                shown === 'online' ? 'bg-success' : 'bg-muted-foreground/60',
              )}
            />
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent side={side} align="end" sideOffset={8} className="min-w-56">
          <DropdownMenuLabel className="font-normal">
            <div className="grid text-start leading-tight">
              <span className="truncate text-[13px] font-medium">{user.name}</span>
              <span className="truncate text-xs text-muted-foreground">
                {user.email} · <span className="capitalize">{user.role}</span>
              </span>
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {(['online', 'away'] as const).map((value) => (
            <DropdownMenuItem key={value} onClick={() => changeStatus.mutate(value)}>
              <span
                className={cn(
                  'mx-0.75 size-2.5 rounded-full',
                  value === 'online' ? 'bg-success' : 'bg-muted-foreground/60',
                )}
              />
              <span className="flex flex-col">
                {value === 'online' ? 'Online' : 'Away'}
                <span className="text-xs text-muted-foreground">
                  {value === 'online' ? 'Gets new chats automatically' : 'No new chats are assigned to you'}
                </span>
              </span>
              {shown === value && <Check className="ms-auto" />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Sun />
              Theme
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {themes.map((t) => (
                <DropdownMenuItem key={t.value} onClick={() => setTheme(t.value)}>
                  <t.icon />
                  {t.label}
                  {theme === t.value && <Check className="ms-auto" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem asChild>
            <Link to="/settings">
              <Settings />
              Settings
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href={DOCS_URL} target="_blank" rel="noreferrer">
              <BookOpen />
              Help & docs
            </a>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setOpen(true)}>
            <LogOut />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <SignOutDialog open={!!open} onOpenChange={setOpen} />
    </>
  )
}
