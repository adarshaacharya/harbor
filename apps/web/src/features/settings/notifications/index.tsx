import { useQuery } from '@tanstack/react-query'
import { BellRing, Download } from 'lucide-react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { playChime } from '@/features/notifications/chime'
import { type MessageAlerts, setNotificationPrefs, useNotificationPrefs } from '@/features/notifications/prefs'
import {
  canInstall,
  currentSubscription,
  disablePush,
  enablePush,
  installApp,
  isInstalled,
  isIos,
  onInstallChange,
  pushSupported,
  sendTestPush,
} from '@/features/notifications/push'
import { authClient, fetchAuthConfig } from '@/lib/auth-client'
import { ContentSection, SettingsBox } from '../components/content-section'

const messageOptions: { value: MessageAlerts; label: string; hint: string }[] = [
  {
    value: 'needs-me',
    label: 'Chats that need me',
    hint: 'Assigned to you, or unassigned while the AI is off',
  },
  { value: 'all', label: 'All chats', hint: 'Every customer message, even ones the AI is answering' },
  { value: 'none', label: 'None', hint: 'Only what lands in your bell' },
]

const supported = typeof Notification !== 'undefined'

function Row({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b px-4 py-3.5 last:border-b-0">
      <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
        <span className="font-medium text-foreground">{title}</span>
        <span className="text-muted-foreground">{hint}</span>
      </div>
      {children}
    </div>
  )
}

export function SettingsNotifications() {
  const prefs = useNotificationPrefs()
  const [permission, setPermission] = useState(supported ? Notification.permission : 'denied')

  async function allow() {
    setPermission(await Notification.requestPermission())
  }

  function test() {
    if (prefs.sound) playChime()
    if (prefs.desktop && permission === 'granted') {
      new Notification('Test notification', { body: 'Pop-ups are working.', icon: '/icons/icon-192.png' })
    }
  }

  return (
    <ContentSection
      title="Notifications"
      desc="Mentions, chats assigned to you, AI handovers and new orders always show in your bell. Choose how this browser gets your attention."
      action={
        <Button variant="outline" size="sm" onClick={test}>
          <BellRing />
          Send a test
        </Button>
      }
    >
      <SettingsBox>
        <Row title="Sound" hint="A short chime for bell items and the messages you pick below.">
          <Switch
            aria-label="Sound"
            checked={prefs.sound}
            onCheckedChange={(sound) => {
              setNotificationPrefs({ sound })
              if (sound) playChime()
            }}
          />
        </Row>
        <Row
          title="Pop-ups"
          hint="A desktop notification when the app is in another tab or minimised. Click it to jump to the chat."
        >
          {permission === 'granted' ? (
            <Switch
              aria-label="Pop-ups"
              checked={prefs.desktop}
              onCheckedChange={(desktop) => setNotificationPrefs({ desktop })}
            />
          ) : permission === 'denied' ? (
            <span className="max-w-64 text-xs text-muted-foreground">
              {supported
                ? 'Blocked for this site. Allow notifications in your browser’s site settings, then reload.'
                : 'This browser does not support pop-ups.'}
            </span>
          ) : (
            <Button size="sm" onClick={allow}>
              Allow pop-ups
            </Button>
          )}
        </Row>
        <PushRow />
        <EmailRow />
        <div className="px-4 py-3.5">
          <span className="font-medium text-foreground">New customer messages</span>
          <RadioGroup
            value={prefs.messages}
            onValueChange={(messages) => setNotificationPrefs({ messages: messages as MessageAlerts })}
            className="mt-3 gap-2.5"
          >
            {messageOptions.map((o) => (
              <div key={o.value} className="flex items-start gap-2.5">
                <RadioGroupItem id={`alerts-${o.value}`} value={o.value} className="mt-0.5" />
                <Label htmlFor={`alerts-${o.value}`} className="flex flex-col items-start gap-0.5 font-normal">
                  <span className="text-[13px] font-medium text-foreground">{o.label}</span>
                  <span className="text-[13px] text-muted-foreground">{o.hint}</span>
                </Label>
              </div>
            ))}
          </RadioGroup>
        </div>
      </SettingsBox>
      <p className="text-xs text-muted-foreground">
        Pop-ups and sounds are for this browser; email is for all your devices.
      </p>
      <InstallRow />
    </ContentSection>
  )
}

function PushRow() {
  const prefs = useNotificationPrefs()
  const [busy, setBusy] = useState(false)
  // The browser is the source of truth; a subscription removed elsewhere turns the switch off here.
  useEffect(() => {
    void currentSubscription().then((sub) => {
      if (Boolean(sub) !== prefs.push) setNotificationPrefs({ push: Boolean(sub) })
    })
  }, [prefs.push])

  async function toggle(on: boolean) {
    setBusy(true)
    try {
      if (on) {
        const ok = await enablePush()
        if (!ok) toast.error('Notifications are blocked for this site. Allow them in your browser’s site settings.')
        else toast.success('Push notifications are on for this device')
      } else {
        await disablePush()
        toast.success('Push notifications are off for this device')
      }
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function test() {
    const { sent } = await sendTestPush()
    toast(sent ? 'Test sent. It shows when this app is in the background or closed.' : 'No device is set up yet')
  }

  const hint = !pushSupported()
    ? isIos() && !isInstalled()
      ? 'On iPhone and iPad, add this app to your Home Screen first (Share → Add to Home Screen), then turn this on there.'
      : 'This browser does not support push notifications.'
    : 'Mentions, chats assigned to you, AI handovers and new orders reach this device even when the app is closed.'

  return (
    <Row title="Push notifications" hint={hint}>
      {pushSupported() && (
        <span className="flex items-center gap-3">
          {prefs.push && (
            <Button size="sm" variant="ghost" onClick={() => void test()}>
              Test
            </Button>
          )}
          {busy && <Spinner />}
          <Switch
            aria-label="Push notifications"
            checked={prefs.push}
            disabled={busy}
            onCheckedChange={(on) => void toggle(on)}
          />
        </span>
      )}
    </Row>
  )
}

/** Installing gives the app its own window and icon, and on iPhone it is what makes push possible. */
function InstallRow() {
  const installable = useSyncExternalStore(onInstallChange, canInstall, () => false)
  if (isInstalled() || !installable) return null
  return (
    <SettingsBox>
      <Row title="Install the app" hint="Opens in its own window with an icon on your desktop or home screen.">
        <Button size="sm" variant="outline" onClick={() => void installApp()}>
          <Download />
          Install
        </Button>
      </Row>
    </SettingsBox>
  )
}

/** Emails about work left waiting (a chat handed to you, an approval), only when the install can send email. */
function EmailRow() {
  const { data: config } = useQuery({ queryKey: ['auth-config'], queryFn: fetchAuthConfig, staleTime: Infinity })
  const { data: session, refetch } = authClient.useSession()
  const [saving, setSaving] = useState(false)
  if (!config?.email || !session) return null
  return (
    <Row
      title="Email"
      hint="When a chat is handed or assigned to you, or an approval or question waits for you, and you haven’t seen it in 5 minutes."
    >
      <Switch
        aria-label="Email"
        checked={session.user.emailAlerts !== false}
        disabled={saving}
        onCheckedChange={async (emailAlerts) => {
          setSaving(true)
          const { error } = await authClient.updateUser({ emailAlerts })
          setSaving(false)
          if (error) toast.error(error.message ?? 'Could not save')
          else void refetch()
        }}
      />
    </Row>
  )
}
