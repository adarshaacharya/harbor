import { createChatLink, type Db, deleteChatLink, inboxes, linkMessage, listChatLinks } from '@harbor/db'
import { type ChatLinkItem, chatLinkBody, standardPhone } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** The shop's WhatsApp number in wa.me form (digits only), or null when no WhatsApp is connected. */
async function whatsappNumber(db: Db) {
  const rows = await db.select().from(inboxes)
  const inbox = rows.find((r) => r.channel === 'whatsapp' && !(r.config as { disconnectedAt?: string }).disconnectedAt)
  // A connected WhatsApp inbox is named after its number.
  return (inbox && standardPhone(inbox.name)?.replace(/\D/g, '')) || null
}

/** Chat links for stories, flyers and bios, with the chats and sales each brought. */
export function chatLinkRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('read', 'Workspace'), async (c) => {
    const number = await whatsappNumber(db)
    const links = await listChatLinks(db)
    return c.json({
      whatsapp: number,
      links: links.map(
        (l): ChatLinkItem => ({
          ...l,
          url: number ? `https://wa.me/${number}?text=${encodeURIComponent(linkMessage(l.message, l.ref))}` : null,
        }),
      ),
    })
  })

  app.post('/', can('update', 'Workspace'), zValidator('json', chatLinkBody), async (c) => {
    return c.json(await createChatLink(db, c.req.valid('json')), 201)
  })

  app.delete('/:id', can('update', 'Workspace'), async (c) => {
    await deleteChatLink(db, c.req.param('id'))
    return c.body(null, 204)
  })

  return app
}
