import { SettingsAgents } from './agents'
import { SettingsRouting } from './routing'
import { SettingsTeam } from './team'
import { SettingsTelegram } from './telegram'

/** Settings pages that are one job for the owner, shown as sections of one page. */
const Stack = ({ children }: { children: React.ReactNode }) => <div className="flex flex-col gap-14">{children}</div>

/** Team: the people, then who gets which chat and when the team is in. */
export function SettingsTeamPage() {
  return (
    <Stack>
      <SettingsTeam />
      <SettingsRouting />
    </Stack>
  )
}

/** Other apps: use the shop's AI from Telegram, Claude and ChatGPT. */
export function SettingsOtherApps() {
  return (
    <Stack>
      <SettingsTelegram />
      <SettingsAgents />
    </Stack>
  )
}
