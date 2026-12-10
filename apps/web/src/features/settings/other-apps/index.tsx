import type { ComponentType, ReactNode } from 'react'
import { ContentSection } from '../components/content-section'
import { AiClientCard } from './ai-apps'
import { AI_CLIENTS } from './ai-clients'
import { TelegramCard } from './telegram'

/**
 * Chat apps the team talks to the shop through. Each is one card that opens its own setup; WhatsApp (owner side),
 * Slack and Discord slot in here as more entries.
 */
const MESSAGE_APPS: { key: string; Card: ComponentType }[] = [{ key: 'telegram', Card: TelegramCard }]

/** Settings › MCP & message apps: the AI apps that can use the shop (MCP), then chat apps for alerts and questions. */
export function SettingsOtherApps() {
  return (
    <div className="flex flex-col gap-12">
      <ContentSection
        title="MCP"
        desc="Look up and manage your shop from the AI app you already use. It signs in as you and asks before every change."
      >
        <Grid label="MCP">
          {AI_CLIENTS.map((client) => (
            <li key={client.key}>
              <AiClientCard client={client} />
            </li>
          ))}
        </Grid>
      </ContentSection>
      <ContentSection title="Message apps" desc="Ask about your shop and get alerts in the chat app on your phone.">
        <Grid label="Message apps">
          {MESSAGE_APPS.map(({ key, Card }) => (
            <li key={key}>
              <Card />
            </li>
          ))}
        </Grid>
      </ContentSection>
    </div>
  )
}

function Grid({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul aria-label={label} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {children}
    </ul>
  )
}
