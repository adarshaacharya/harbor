import { Body, Button, Container, Head, Hr, Html, Link, Preview, Section, Text } from 'react-email'

/**
 * The look of every email the app sends: who it's from, a few lines, then one button (with the link spelled out)
 * or a code to type in.
 */
export type ActionEmailProps = {
  /** Who it's from, shown on top: the shop, or the app for account emails. */
  from: string
  /** The inbox preview line. */
  preview: string
  lines: string[]
  action?: { label: string; url: string }
  /** A code to type in, shown large instead of a button. */
  code?: string
  /** A small line under the button, e.g. how long the link works or what to do if it wasn't you. */
  note?: string
}

const font = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
const ink = '#1c1917'
const muted = '#78716c'
const accent = '#d4441f'

export function ActionEmail({ from, preview, lines, action, code, note }: ActionEmailProps) {
  return (
    <Html lang="en">
      <Head>
        <meta name="color-scheme" content="light only" />
      </Head>
      <Preview>{preview}</Preview>
      <Body style={{ backgroundColor: '#f5f5f4', fontFamily: font, margin: 0, padding: '32px 12px' }}>
        <Container style={{ backgroundColor: '#ffffff', borderRadius: 12, maxWidth: 480, padding: '28px 28px 24px' }}>
          <Text style={{ color: muted, fontSize: 13, fontWeight: 600, margin: '0 0 20px' }}>{from}</Text>
          {lines.map((line) => (
            <Text key={line} style={{ color: ink, fontSize: 15, lineHeight: '24px', margin: '0 0 14px' }}>
              {line}
            </Text>
          ))}
          {code && (
            <Text
              style={{
                backgroundColor: '#f5f5f4',
                borderRadius: 8,
                color: ink,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 30,
                fontWeight: 700,
                letterSpacing: '8px',
                margin: '20px 0 8px',
                padding: '14px 0',
                textAlign: 'center',
              }}
            >
              {code}
            </Text>
          )}
          {action && (
            <Section style={{ margin: '24px 0 8px' }}>
              <Button
                href={action.url}
                style={{
                  backgroundColor: accent,
                  borderRadius: 8,
                  color: '#ffffff',
                  fontSize: 15,
                  fontWeight: 600,
                  padding: '11px 20px',
                }}
              >
                {action.label}
              </Button>
            </Section>
          )}
          {note && <Text style={{ color: muted, fontSize: 13, lineHeight: '20px', margin: '16px 0 0' }}>{note}</Text>}
          {action && (
            <>
              <Hr style={{ borderColor: '#e7e5e4', margin: '24px 0 16px' }} />
              <Text style={{ color: muted, fontSize: 12, lineHeight: '18px', margin: 0 }}>
                Button not working? Open this link:{' '}
                <Link href={action.url} style={{ color: muted, wordBreak: 'break-all' }}>
                  {action.url}
                </Link>
              </Text>
            </>
          )}
        </Container>
      </Body>
    </Html>
  )
}
