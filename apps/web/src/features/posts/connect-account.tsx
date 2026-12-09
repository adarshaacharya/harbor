import { type PostAccountBody, type PostAccountNetwork, postAccountBody } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FieldGroup } from '@/components/ui/field'
import { checkPostAccount, connectPostAccount, postsQuery } from '@/lib/api'

/** Where the owner makes the keys, and what to know before they do. */
const HOW: Record<PostAccountNetwork, { title: string; hint: string; href: string; link: string }> = {
  threads: {
    title: 'Add a Threads account',
    hint: 'Make a Meta app with the Threads use case, add your account as a Threads tester, and paste a long-lived token. It renews itself.',
    href: 'https://developers.facebook.com/docs/threads/get-started',
    link: 'Threads setup guide',
  },
  x: {
    title: 'Add an X account',
    hint: 'Make an app with Read and Write access and paste its four keys. X charges your developer account for each post.',
    href: 'https://console.x.com',
    link: 'X developer console',
  },
  pinterest: {
    title: 'Add a Pinterest account',
    hint: 'Make an app and paste its ID and secret. Until Pinterest approves the app, only you see its pins.',
    href: 'https://developers.pinterest.com/apps/',
    link: 'Pinterest apps',
  },
}

const EMPTY: Record<PostAccountNetwork, PostAccountBody> = {
  threads: { network: 'threads', accessToken: '' },
  x: { network: 'x', apiKey: '', apiSecret: '', accessToken: '', accessSecret: '' },
  pinterest: { network: 'pinterest', appId: '', appSecret: '', boardId: '' },
}

/** Paste the keys made in the app; they're checked with it before the account is added. Pinterest then asks for a board. */
export function ConnectAccount({ network, onDone }: { network: PostAccountNetwork; onDone: () => void }) {
  const queryClient = useQueryClient()
  const [boards, setBoards] = useState<{ id: string; name: string }[] | null>(null)
  const save = useMutation({
    mutationFn: async (body: PostAccountBody) => {
      if (body.network === 'pinterest' && !boards) {
        const found = await checkPostAccount(body)
        if (!found.boards.length) throw new Error('Make a board in Pinterest first')
        setBoards(found.boards)
        return null
      }
      return connectPostAccount(body)
    },
    onSuccess: (made) => {
      if (!made) return
      toast.success(`Added ${made.name}`)
      void queryClient.invalidateQueries({ queryKey: postsQuery.queryKey })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: EMPTY[network],
    validators: { onChange: postAccountBody },
    onSubmit: ({ value }) => save.mutateAsync(value),
  })
  const how = HOW[network]
  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5 text-[13px]">
        <DialogHeader>
          <DialogTitle className="text-[15px]">{how.title}</DialogTitle>
          <DialogDescription className="text-[13px] text-pretty">
            {how.hint}{' '}
            <a href={how.href} target="_blank" rel="noreferrer" className="underline">
              {how.link}
            </a>
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          {network === 'threads' && (
            <form.AppField name="accessToken">{(f) => <f.PasswordField label="Access token" />}</form.AppField>
          )}
          {network === 'x' && (
            <>
              <form.AppField name="apiKey">{(f) => <f.PasswordField label="API key" />}</form.AppField>
              <form.AppField name="apiSecret">{(f) => <f.PasswordField label="API key secret" />}</form.AppField>
              <form.AppField name="accessToken">{(f) => <f.PasswordField label="Access token" />}</form.AppField>
              <form.AppField name="accessSecret">
                {(f) => <f.PasswordField label="Access token secret" />}
              </form.AppField>
            </>
          )}
          {network === 'pinterest' && (
            <>
              <form.AppField name="appId">{(f) => <f.TextField label="App ID" disabled={!!boards} />}</form.AppField>
              <form.AppField name="appSecret">
                {(f) => <f.PasswordField label="App secret" disabled={!!boards} />}
              </form.AppField>
              {boards && (
                <form.AppField name="boardId">
                  {(f) => (
                    <f.SelectField
                      label="Board"
                      placeholder="Pick a board"
                      options={boards.map((b) => ({ value: b.id, label: b.name }))}
                    />
                  )}
                </form.AppField>
              )}
            </>
          )}
        </FieldGroup>
        <form.FormError error={save.error} />
        <DialogFooter>
          <Button type="button" size="sm" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton size="sm">{network === 'pinterest' && !boards ? 'Next' : 'Add account'}</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
