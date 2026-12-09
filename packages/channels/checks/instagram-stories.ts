/**
 * Checks reading Instagram story events from sample webhooks: a reply to the shop's story keeps which story, a story
 * that tags the shop is marked as a mention (not a blank message), and a plain message has neither.
 *
 *   pnpm --filter @harbor/channels check:stories
 */
import { createMetaMessagingAdapter } from '../src/meta-messaging.ts'

const ig = createMetaMessagingAdapter('instagram', {
  accessToken: 'tok',
  graphVersion: 'v25.0',
  publicUrl: 'https://x',
})
const hook = (message: Record<string, unknown>) => ({
  object: 'instagram',
  entry: [
    {
      id: '178',
      time: 1,
      messaging: [{ sender: { id: '901' }, recipient: { id: '178' }, timestamp: 1_700_000_000_000, message }],
    },
  ],
})
let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}
type Event = { kind: string; text?: string; referral?: { sourceType?: string; sourceUrl?: string; sourceId?: string } }
const first = (payload: unknown) => (ig.parseWebhook(payload) as Event[])[0]

let e = first(
  hook({ mid: 'm1', text: 'Is this in red?', reply_to: { story: { url: 'https://cdn/story1', id: 's1' } } }),
)
check(
  'a story reply keeps the words and which story',
  e?.text === 'Is this in red?' &&
    e.referral?.sourceType === 'story' &&
    e.referral.sourceUrl === 'https://cdn/story1' &&
    e.referral.sourceId === 's1',
  JSON.stringify(e),
)
e = first(hook({ mid: 'm2', attachments: [{ type: 'story_mention', payload: { url: 'https://cdn/theirs' } }] }))
check(
  'a story that tags the shop is a mention',
  e?.kind === 'message' && e.referral?.sourceType === 'story_mention' && e.referral.sourceUrl === 'https://cdn/theirs',
  JSON.stringify(e),
)
e = first(hook({ mid: 'm3', text: 'hello' }))
check('a plain message has no story', e?.text === 'hello' && !e.referral, JSON.stringify(e))

console.log(`\n${passed}/${total} passed`)
process.exit(passed === total ? 0 : 1)
