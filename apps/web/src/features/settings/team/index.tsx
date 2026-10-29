import { addTeammateBody, SHOP_ROLES, type ShopRole, type ShopTeammate } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { Copy, KeyRound, MoreHorizontal, ShieldCheck, Trash2, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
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
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { ContactAvatar } from '@/features/inbox/channel'
import { useCurrentUser } from '@/hooks/use-current-user'
import { addTeammate, removeTeammate, resetTeammatePassword, setTeammateRole, teamQuery, usersQuery } from '@/lib/api'
import { fetchAuthConfig } from '@/lib/auth-client'
import { cn } from '@/lib/utils'
import { ContentSection, SettingsBox } from '../components/content-section'

export const roleLabel: Record<ShopRole, string> = { owner: 'Owner', admin: 'Admin', agent: 'Agent' }
export const roleHelp: Record<ShopRole, string> = {
  owner: 'Everything an admin can do, plus adding and removing other owners.',
  admin: 'Manages the team, channels, products and settings.',
  agent: 'Answers conversations, takes over from the AI and confirms orders.',
}

const COLS =
  'grid grid-cols-[minmax(0,1fr)_104px_28px] items-center gap-2 md:grid-cols-[minmax(0,1fr)_140px_32px] md:gap-3'

// The server's rules; here the password is always filled in (it is generated), unless an invite is emailed.
const teammateForm = z.object({ ...addTeammateBody.shape, password: addTeammateBody.shape.password.unwrap() })
const inviteForm = z.object({ ...addTeammateBody.shape, password: z.string() })

const blankTeammate = () => ({ name: '', email: '', role: 'agent' as ShopRole, password: generatePassword() })

function generatePassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return Array.from(bytes, (b) => 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 56]).join('')
}

export function SettingsTeam() {
  const me = useCurrentUser()
  const isAdmin = me?.role === 'owner' || me?.role === 'admin'
  const [adding, setAdding] = useState(false)

  const { data: members = [], isPending, error } = useQuery({ ...teamQuery, enabled: isAdmin })

  if (me && !isAdmin) {
    return (
      <ContentSection title="Team" desc="People who work in this shop.">
        <Alert>
          <ShieldCheck />
          <AlertTitle>Owners and admins only</AlertTitle>
          <AlertDescription>Ask an admin to add teammates or change roles.</AlertDescription>
        </Alert>
      </ContentSection>
    )
  }

  return (
    <ContentSection
      title="Team"
      desc="People who work in this shop and what they can do. Each shop has its own team; one person can be in several."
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
            <MemberRow key={m.id} member={m} myRole={me?.role ?? 'agent'} />
          ))}
        </SettingsBox>
      )}
      <div className="grid gap-2.5 md:grid-cols-3">
        {SHOP_ROLES.map((r) => (
          <div key={r} className="flex flex-col gap-0.5 rounded-[10px] bg-sidebar px-3.5 py-3">
            <span className="font-medium text-foreground">{roleLabel[r]}</span>
            <span className="text-muted-foreground">{roleHelp[r]}</span>
          </div>
        ))}
      </div>
      <AddTeammateDialog open={adding} onOpenChange={setAdding} myRole={me?.role ?? 'agent'} />
    </ContentSection>
  )
}

/** Roles someone may hand out: only owners make owners. */
const assignable = (myRole: string) => SHOP_ROLES.filter((r) => r !== 'owner' || myRole === 'owner')

function MemberRow({ member, myRole }: { member: ShopTeammate; myRole: string }) {
  const queryClient = useQueryClient()
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: teamQuery.queryKey })
    void queryClient.invalidateQueries({ queryKey: usersQuery.queryKey })
  }
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [newPassword, setNewPassword] = useState<string>()
  const isSelf = member.you
  // Only an owner can change or remove an owner.
  const locked = isSelf || (member.role === 'owner' && myRole !== 'owner')

  const setRole = useMutation({
    mutationFn: (next: ShopRole) => setTeammateRole(member.id, next),
    onSuccess: (_data, next) => {
      toast.success(`${member.name} is now ${roleLabel[next].toLowerCase()}`)
      refresh()
    },
    onError: (err) => toast.error(err.message),
  })
  const remove = useMutation({
    mutationFn: () => removeTeammate(member.id),
    onSuccess: () => {
      toast.success(`Removed ${member.name} from this shop`)
      refresh()
    },
    onError: (err) => toast.error(err.message),
  })
  const resetPassword = useMutation({
    mutationFn: (password: string) => resetTeammatePassword(member.id, password).then(() => password),
    onSuccess: (password) => setNewPassword(password),
    onError: (err) => toast.error(err.message),
  })

  return (
    <div className={cn(COLS, 'border-t px-4 py-3')}>
      <div className="flex min-w-0 items-center gap-3">
        <ContactAvatar name={member.name || member.email} className="[&>span:first-child]:size-8.5" />
        <div className="flex min-w-0 flex-col">
          <span className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
            {member.name}
            {isSelf && <Badge variant="muted">You</Badge>}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {member.email}
            <span className="max-md:hidden"> · joined {format(new Date(member.joinedAt), 'd MMM yyyy')}</span>
            {member.otherShops > 0 && (
              <span className="max-md:hidden">
                {' '}
                · in {member.otherShops} other {member.otherShops === 1 ? 'shop' : 'shops'}
              </span>
            )}
          </span>
        </div>
      </div>
      <div>
        <Select
          value={member.role}
          disabled={locked || setRole.isPending}
          onValueChange={(value) => setRole.mutate(value as ShopRole)}
        >
          <SelectTrigger size="sm" aria-label={`Role for ${member.name}`} className="w-full max-md:h-10">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {(locked ? SHOP_ROLES : assignable(myRole)).map((r) => (
                <SelectItem key={r} value={r}>
                  {roleLabel[r]}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      <div className="flex justify-end">
        {!locked && (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${member.name}`}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuItem
                  disabled={member.otherShops > 0}
                  onClick={() => resetPassword.mutate(generatePassword())}
                >
                  <KeyRound />
                  {member.otherShops > 0 ? 'Password is theirs (in other shops)' : 'Reset password'}
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setConfirmRemove(true)}>
                <Trash2 />
                Remove from this shop
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove {member.name} from this shop?</AlertDialogTitle>
              <AlertDialogDescription>
                They lose access to this shop right away and their open chats here become unassigned. Their account and
                any other shops they are in are not affected.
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

export function AddTeammateDialog({
  open,
  onOpenChange,
  myRole,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  myRole: string
}) {
  const queryClient = useQueryClient()
  // Kept stable: TanStack Form resets an untouched form whenever its defaults change.
  const [defaultValues] = useState(blankTeammate)
  const [created, setCreated] = useState<{ email: string; password: string }>()

  const { data: config } = useQuery({ queryKey: ['auth-config'], queryFn: fetchAuthConfig, staleTime: Infinity })
  const invite = Boolean(config?.email)
  const create = useMutation({
    mutationFn: addTeammate,
    onSuccess: ({ created: isNew, invited }, body) => {
      void queryClient.invalidateQueries({ queryKey: teamQuery.queryKey })
      void queryClient.invalidateQueries({ queryKey: usersQuery.queryKey })
      // Someone who already has an account keeps their own password.
      if (invited) toast.success(`Invite sent to ${body.email}`)
      else if (isNew) setCreated({ email: body.email, password: body.password ?? '' })
      else toast.success(`${body.name} joined this shop. They sign in with their existing password.`)
      onOpenChange(false)
      form.reset(blankTeammate(), { keepDefaultValues: true })
    },
  })
  const form = useAppForm({
    defaultValues,
    validators: { onChange: invite ? inviteForm : teammateForm },
    onSubmit: ({ value }) =>
      create.mutateAsync({
        ...value,
        name: value.name.trim(),
        email: value.email.trim(),
        password: invite ? undefined : value.password,
      }),
  })

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <form.AppForm>
            <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-6">
              <DialogHeader>
                <DialogTitle>Add teammate</DialogTitle>
                <DialogDescription>
                  {invite
                    ? 'They get an email to choose a password. Someone who already has an account joins as they are.'
                    : 'Someone new signs in with this email and the temporary password. Someone who already has an account (in another shop) keeps theirs.'}
                </DialogDescription>
              </DialogHeader>
              <FieldGroup>
                <form.AppField name="name">{(field) => <field.TextField label="Name" maxLength={80} />}</form.AppField>
                <form.AppField name="email">{(field) => <field.TextField label="Email" type="email" />}</form.AppField>
                <form.AppField name="role">
                  {(field) => (
                    <field.SelectField
                      label="Role"
                      options={assignable(myRole).map((r) => ({ value: r, label: roleLabel[r] }))}
                      description={roleHelp[field.state.value]}
                    />
                  )}
                </form.AppField>
                {!invite && (
                  <form.AppField name="password">
                    {(field) => (
                      <field.TextField
                        label="Temporary password"
                        maxLength={128}
                        description="Generated for you. Share it privately. Not used if they already have an account."
                      />
                    )}
                  </form.AppField>
                )}
              </FieldGroup>
              {config && !invite && (
                <p className="text-sm text-muted-foreground">
                  To email invites instead, set up email on your server (SMTP_URL).
                </p>
              )}
              <form.FormError error={create.error} />
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
                <form.SubmitButton>{invite ? 'Send invite' : 'Add teammate'}</form.SubmitButton>
              </DialogFooter>
            </form>
          </form.AppForm>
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
