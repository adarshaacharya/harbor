import { useMutation, useQuery } from '@tanstack/react-query'
import { Plus, User, UserPlus } from 'lucide-react'
import { useDeferredValue, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useAbility } from '@/hooks/use-ability'
import { contactsQuery, createContact } from '@/lib/api'
import { NewOrderDialog } from './new-order'

const SHOWN = 8
const NEW = 'new-customer'

/**
 * "New order" on the Orders page, for a customer who called or walked in: pick them (or add them by name or phone),
 * then the same order form as in a chat.
 */
export function NewOrderButton() {
  const canCreate = useAbility().can('create', 'Order')
  const [picking, setPicking] = useState(false)
  const [contactId, setContactId] = useState<string | null>(null)
  if (!canCreate) return null
  return (
    <>
      <Button size="sm" onClick={() => setPicking(true)}>
        <Plus data-icon="inline-start" />
        New order
      </Button>
      <Dialog open={picking} onOpenChange={setPicking}>
        <DialogContent className="overflow-hidden p-0 sm:max-w-md" showCloseButton={false}>
          <DialogTitle className="sr-only">Who is the order for?</DialogTitle>
          {picking && (
            <PickCustomer
              onPick={(id) => {
                setPicking(false)
                setContactId(id)
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      {contactId && (
        <NewOrderDialog
          contactId={contactId}
          conversationId={null}
          open
          onOpenChange={(open) => !open && setContactId(null)}
        />
      )}
    </>
  )
}

function PickCustomer({ onPick }: { onPick: (contactId: string) => void }) {
  const [typed, setTyped] = useState('')
  const search = useDeferredValue(typed.trim())
  const { data, isFetching } = useQuery(contactsQuery({ table: { page: 1, perPage: SHOWN, search } }))
  const add = useMutation({
    // Digits read as a phone number, anything else as a name.
    mutationFn: () =>
      createContact(/^[+\d\s()-]{6,}$/.test(search) ? { name: search, phone: search } : { name: search }),
    onSuccess: ({ id }) => onPick(id),
    onError: (err) => toast.error(err.message),
  })
  const customers = data?.items ?? []
  // Results arrive after typing, so the highlight is kept here: the first customer found, not "New customer", unless
  // the owner moves to it (Enter shouldn't make a duplicate).
  const [moved, setMoved] = useState('')
  // cmdk also moves the highlight itself as results load; only the owner's keys and pointer count.
  const byOwner = useRef(false)
  const known = moved === NEW || customers.some((c) => c.id === moved)
  const active = known ? moved : (customers[0]?.id ?? NEW)
  return (
    <Command
      shouldFilter={false}
      value={active}
      onValueChange={(value) => byOwner.current && setMoved(value)}
      onKeyDown={(e) => {
        byOwner.current = e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End'
      }}
      onPointerMove={() => {
        byOwner.current = true
      }}
      className="text-[13px]"
    >
      <CommandInput
        value={typed}
        onValueChange={(text) => {
          setTyped(text)
          setMoved('')
        }}
        placeholder="Who is the order for? Name or phone"
      />
      <CommandList>
        {!isFetching && <CommandEmpty>No customer found.</CommandEmpty>}
        {customers.length > 0 && (
          <CommandGroup heading={search ? 'Customers' : 'Recent customers'}>
            {customers.map((c) => (
              <CommandItem key={c.id} value={c.id} onSelect={() => onPick(c.id)}>
                <User />
                <span className="flex-1 truncate">{c.name ?? c.phone ?? c.email ?? 'Customer'}</span>
                {c.name && (c.phone || c.email) && (
                  <span className="text-xs text-muted-foreground">{c.phone ?? c.email}</span>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {search.length >= 2 && (
          <CommandGroup>
            <CommandItem value={NEW} disabled={add.isPending} onSelect={() => add.mutate()}>
              <UserPlus />
              <span className="truncate">New customer “{search}”</span>
            </CommandItem>
          </CommandGroup>
        )}
      </CommandList>
    </Command>
  )
}
