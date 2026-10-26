import { Link } from '@tanstack/react-router'
import { Check, LogOut, Monitor, Moon, Settings, Sun } from 'lucide-react'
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
  if (!user) return null

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Account: ${user.name}`}
          className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Avatar className="size-7.5">
            <AvatarImage src={user.avatar} alt="" />
            <AvatarFallback className="bg-primary/12 text-[11px] font-semibold text-primary">
              {user.initials}
            </AvatarFallback>
          </Avatar>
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
