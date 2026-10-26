import { ROLES, type Role } from '@omni/shared/permissions'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { Copy, KeyRound, MoreHorizontal, ShieldBan, ShieldCheck, Trash2, UserPlus } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { ContactAvatar } from '@/features/inbox/channel'
import { useCurrentUser } from '@/hooks/use-current-user'
import { authClient } from '@/lib/auth-client'
import { cn } from '@/lib/utils'
import { ContentSection, SettingsBox } from '../components/content-section'

type Member = {
  id: string
  name: string
  email: string
  role?: string | null
  banned?: boolean | null
  createdAt: Date | string
}

const roleLabel: Record<Role, string> = { admin: 'Admin', agent: 'Agent' }
const roleHelp: Record<Role, string> = {
  admin: 'Manages the team, channels, products and settings.',
  agent: 'Answers conversations, takes over from the AI and confirms orders.',
}

const COLS =
  'grid grid-cols-[minmax(0,1fr)_104px_28px] items-center gap-2 md:grid-cols-[minmax(0,1fr)_140px_32px] md:gap-3'

/** Throws the Better Auth error so React Query surfaces it. */
async function unwrap<T>(promise: Promise<{ data: T | null; error: { message?: string } | null }>) {
  const { data, error } = await promise
  if (error) throw new Error(error.message ?? 'Request failed')
  return data as T
}

function generatePassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return Array.from(bytes, (b) => 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 56]).join('')
}

export function SettingsTeam() {
  const me = useCurrentUser()
  const isAdmin = me?.role === 'admin'
  const [adding, setAdding] = useState(false)

  const { data, isPending, error } = useQuery({
    queryKey: ['team'],
    queryFn: () => unwrap(authClient.admin.listUsers({ query: { limit: 200, sortBy: 'createdAt' } })),
    enabled: isAdmin,
  })
  const members = (data?.users ?? []) as Member[]

  if (me && !isAdmin) {
    return (
      <ContentSection title="Team" desc="People who can use this inbox.">
        <Alert>
          <ShieldCheck />
          <AlertTitle>Admins only</AlertTitle>
          <AlertDescription>Ask an admin to add teammates or change roles.</AlertDescription>
        </Alert>
      </ContentSection>
    )
  }

  return (
    <ContentSection
      title="Team"
      desc="Add teammates and choose what they can do. Admins manage settings, agents work the inbox."
      action={
        <Button onClick={() => setAdding(true)} className="max-md:h-10">
          <UserPlus data-icon="inline-start" />
          Add teammate
        </Button>
      }
    >
      {isPending && <Skeleton className="h-40 w-full rounded-xl" />}
      {error && <p className="text-destructive">Could not load the team.</p>}

      {!isPending && !error && (
        <SettingsBox>
          <div className={cn(COLS, 'h-8.5 bg-sidebar px-4 text-xs text-muted-foreground')}>
            <span>Member</span>
            <span>Role</span>
            <span />
          </div>
          {members.map((m) => (
            <MemberRow key={m.id} member={m} isSelf={m.email === me?.email} />
          ))}
        </SettingsBox>
      )}
      <div className="grid gap-2.5 md:grid-cols-2">
        {ROLES.map((r) => (
          <div key={r} className="flex flex-col gap-0.5 rounded-[10px] bg-sidebar px-3.5 py-3">
            <span className="font-medium text-foreground">{roleLabel[r]}</span>
            <span className="text-muted-foreground">{roleHelp[r]}</span>
          </div>
        ))}
      </div>
      <AddTeammateDialog open={adding} onOpenChange={setAdding} />
    </ContentSection>
  )
}

function MemberRow({ member, isSelf }: { member: Member; isSelf: boolean }) {
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['team'] })
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [newPassword, setNewPassword] = useState<string>()
  const role = (member.role ?? 'agent') as Role

  const setRole = useMutation({
    mutationFn: (next: Role) => unwrap(authClient.admin.setRole({ userId: member.id, role: next })),
    onSuccess: (_data, next) => {
      toast.success(`${member.name} is now ${roleLabel[next].toLowerCase()}`)
      void refresh()
    },
  })
  const toggleBan = useMutation({
    mutationFn: () =>
      unwrap(
        member.banned
          ? authClient.admin.unbanUser({ userId: member.id })
          : authClient.admin.banUser({ userId: member.id, banReason: 'Disabled by an admin' }),
      ),
    onSuccess: () => {
      toast.success(member.banned ? `${member.name} can sign in again` : `${member.name} can no longer sign in`)
      void refresh()
    },
  })
  const remove = useMutation({
    mutationFn: () => unwrap(authClient.admin.removeUser({ userId: member.id })),
    onSuccess: () => {
      toast.success(`Removed ${member.name}`)
      void refresh()
    },
  })
  const resetPassword = useMutation({
    mutationFn: (password: string) =>
      unwrap(authClient.admin.setUserPassword({ userId: member.id, newPassword: password })).then(() => password),
    onSuccess: (password) => setNewPassword(password),
  })

  return (
    <div className={cn(COLS, 'border-t px-4 py-3')}>
      <div className={cn('flex min-w-0 items-center gap-3', member.banned && 'opacity-70')}>
        <ContactAvatar name={member.name || member.email} className="[&>span:first-child]:size-8.5" />
        <div className="flex min-w-0 flex-col">
          <span className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
            {member.name}
            {isSelf && <Badge variant="muted">You</Badge>}
            {member.banned && <Badge variant="danger">Sign-in disabled</Badge>}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {member.email}
            <span className="max-md:hidden"> · joined {format(new Date(member.createdAt), 'd MMM yyyy')}</span>
          </span>
        </div>
      </div>
      <div>
        <Select
          value={role}
          disabled={isSelf || setRole.isPending}
          onValueChange={(value) => setRole.mutate(value as Role)}
        >
          <SelectTrigger size="sm" aria-label={`Role for ${member.name}`} className="w-full max-md:h-10">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {ROLES.map((r) => (
                <SelectItem key={r} value={r}>
                  {roleLabel[r]}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      <div className="flex justify-end">
        {!isSelf && (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${member.name}`}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={() => resetPassword.mutate(generatePassword())}>
                  <KeyRound />
                  Reset password
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => toggleBan.mutate()}>
                  {member.banned ? <ShieldCheck /> : <ShieldBan />}
                  {member.banned ? 'Enable sign-in' : 'Disable sign-in'}
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setConfirmRemove(true)}>
                <Trash2 />
                Remove from team
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove {member.name}?</AlertDialogTitle>
              <AlertDialogDescription>
                They lose access right away. Their past replies stay in conversations.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={() => remove.mutate()}>Remove</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <CredentialsDialog
          open={Boolean(newPassword)}
          onOpenChange={(open) => !open && setNewPassword(undefined)}
          title={`New password for ${member.name}`}
          email={member.email}
          password={newPassword ?? ''}
        />
      </div>
    </div>
  )
}

function AddTeammateDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState({ name: '', email: '', role: 'agent' as Role, password: generatePassword() })
  const [created, setCreated] = useState<{ email: string; password: string }>()

  const create = useMutation({
    mutationFn: () =>
      unwrap(
        authClient.admin.createUser({ name: form.name, email: form.email, password: form.password, role: form.role }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['team'] })
      setCreated({ email: form.email, password: form.password })
      onOpenChange(false)
      setForm({ name: '', email: '', role: 'agent', password: generatePassword() })
    },
  })

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    create.mutate()
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={onSubmit} className="flex flex-col gap-6">
            <DialogHeader>
              <DialogTitle>Add teammate</DialogTitle>
              <DialogDescription>They sign in with this email and the temporary password.</DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="t-name">Name</FieldLabel>
                <Input
                  id="t-name"
                  required
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="t-email">Email</FieldLabel>
                <Input
                  id="t-email"
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="t-role">Role</FieldLabel>
                <Select value={form.role} onValueChange={(value) => setForm((f) => ({ ...f, role: value as Role }))}>
                  <SelectTrigger id="t-role">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {ROLES.map((r) => (
                        <SelectItem key={r} value={r}>
                          {roleLabel[r]}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <FieldDescription>{roleHelp[form.role]}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="t-password">Temporary password</FieldLabel>
                <Input
                  id="t-password"
                  required
                  minLength={10}
                  value={form.password}
                  onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                />
                <FieldDescription>Generated for you. Share it privately.</FieldDescription>
              </Field>
            </FieldGroup>
            {create.error && (
              <Alert variant="destructive">
                <AlertDescription>{create.error.message}</AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={create.isPending}>
                {create.isPending && <Spinner data-icon="inline-start" />}
                Add teammate
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <CredentialsDialog
        open={Boolean(created)}
        onOpenChange={(o) => !o && setCreated(undefined)}
        title="Teammate added"
        email={created?.email ?? ''}
        password={created?.password ?? ''}
      />
    </>
  )
}

function CredentialsDialog({
  open,
  onOpenChange,
  title,
  email,
  password,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  email: string
  password: string
}) {
  const signInUrl = `${window.location.origin}/sign-in`
  const text = `Sign in at ${signInUrl}\nEmail: ${email}\nPassword: ${password}`

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Share these details privately. The password is shown only once.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="cred-email">Email</FieldLabel>
            <Input id="cred-email" readOnly value={email} />
          </Field>
          <Field>
            <FieldLabel htmlFor="cred-password">Password</FieldLabel>
            <InputGroup>
              <InputGroupInput id="cred-password" readOnly value={password} className="font-mono" />
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  size="icon-xs"
                  aria-label="Copy password"
                  onClick={() => navigator.clipboard.writeText(password).then(() => toast.success('Password copied'))}
                >
                  <Copy />
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => navigator.clipboard.writeText(text).then(() => toast.success('Sign-in details copied'))}
          >
            <Copy data-icon="inline-start" />
            Copy all
          </Button>
          <Button onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
