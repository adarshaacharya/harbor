import { BellRing } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { playChime } from '@/features/notifications/chime'
import { type MessageAlerts, setNotificationPrefs, useNotificationPrefs } from '@/features/notifications/prefs'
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
      new Notification('Test notification', { body: 'Pop-ups are working.', icon: '/images/favicon.png' })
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
      <p className="text-xs text-muted-foreground">These settings apply to this browser only.</p>
    </ContentSection>
  )
}
