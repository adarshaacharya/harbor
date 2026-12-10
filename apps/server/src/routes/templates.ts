import { type RemoteTemplate, whatsAppTemplatesFor } from '@harbor/channels'
import { asc, type Db, eq, messageTemplates, metaCredentials } from '@harbor/db'
import { createTemplateBody, type MessageTemplate, templateVariables } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

type Body = ReturnType<typeof createTemplateBody.parse>

const toItem = (t: typeof messageTemplates.$inferSelect): MessageTemplate => ({
  id: t.id,
  name: t.name,
  language: t.language,
  category: t.category,
  status: t.status,
  components: t.components,
  rejectedReason: t.rejectedReason,
  updatedAt: t.updatedAt.toISOString(),
})

/** Meta's component format, with the sample values its reviewers need for each variable. */
function toComponents(b: Body) {
  const components: Record<string, unknown>[] = []
  if (b.header) {
    components.push({
      type: 'HEADER',
      format: 'TEXT',
      text: b.header,
      ...(templateVariables(b.header) && { example: { header_text: b.examples.header } }),
    })
  }
  components.push({
    type: 'BODY',
    text: b.body,
    ...(templateVariables(b.body) && { example: { body_text: [b.examples.body] } }),
  })
  if (b.footer) components.push({ type: 'FOOTER', text: b.footer })
  if (b.buttons.length) {
    components.push({
      type: 'BUTTONS',
      buttons: b.buttons.map((btn) =>
        btn.type === 'URL' ? { type: 'URL', text: btn.text, url: btn.url } : { type: 'QUICK_REPLY', text: btn.text },
      ),
    })
  }
  return components
}

async function save(db: Db, t: RemoteTemplate) {
  const values = {
    externalId: t.id,
    name: t.name,
    language: t.language,
    category: t.category,
    status: t.status,
    components: t.components,
    rejectedReason: t.rejectedReason,
    updatedAt: new Date(),
  }
  await db
    .insert(messageTemplates)
    .values(values)
    .onConflictDoUpdate({
      target: [messageTemplates.shopId, messageTemplates.name, messageTemplates.language],
      set: values,
    })
}

/** WhatsApp templates: listed from our mirror, created and synced through Meta. */
export function templateRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()
  // The shop's own WhatsApp Business Account and token.
  const shopTemplates = async () => whatsAppTemplatesFor(await metaCredentials(db, 'whatsapp'))

  app.get('/', can('read', 'Template'), async (c) => {
    const rows = await db.select().from(messageTemplates).orderBy(asc(messageTemplates.name))
    // Whether WhatsApp can send them is the inbox's to say (`whatsAppStep`), as on every other screen.
    return c.json({ items: rows.map(toItem) })
  })

  // Pulls every template from Meta; ones deleted there disappear here too.
  app.post('/sync', can('manage', 'Template'), async (c) => {
    try {
      const remote = await (await shopTemplates()).list()
      for (const t of remote) await save(db, t)
      const keep = new Set(remote.map((t) => `${t.name}:${t.language}`))
      for (const row of await db.select().from(messageTemplates)) {
        if (!keep.has(`${row.name}:${row.language}`)) {
          await db.delete(messageTemplates).where(eq(messageTemplates.id, row.id))
        }
      }
      return c.json({ synced: remote.length })
    } catch (err) {
      return c.json({ error: (err as Error).message }, 502)
    }
  })

  app.post('/', can('manage', 'Template'), zValidator('json', createTemplateBody), async (c) => {
    const body = c.req.valid('json')
    const needs = { header: templateVariables(body.header), body: templateVariables(body.body) }
    if (body.examples.header.length !== needs.header || body.examples.body.length !== needs.body) {
      return c.json({ error: 'Give a sample value for every variable' }, 400)
    }
    try {
      const components = toComponents(body)
      const created = await (await shopTemplates()).create({
        name: body.name,
        language: body.language,
        category: body.category,
        components,
      })
      await save(db, {
        id: created.id,
        name: body.name,
        language: body.language,
        category: created.category ?? body.category,
        status: created.status ?? 'PENDING',
        components: components as RemoteTemplate['components'],
        rejectedReason: null,
      })
      return c.json({ id: created.id, status: created.status }, 201)
    } catch (err) {
      return c.json({ error: (err as Error).message }, 502)
    }
  })

  app.delete('/:id', can('manage', 'Template'), async (c) => {
    const [row] = await db
      .select()
      .from(messageTemplates)
      .where(eq(messageTemplates.id, c.req.param('id')))
    if (!row) return c.json({ error: 'Template not found' }, 404)
    try {
      await (await shopTemplates()).remove(row.name)
      await db.delete(messageTemplates).where(eq(messageTemplates.name, row.name))
      return c.json({ ok: true })
    } catch (err) {
      return c.json({ error: (err as Error).message }, 502)
    }
  })

  return app
}
