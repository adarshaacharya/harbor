import { randomBytes, randomUUID } from 'node:crypto'
import { and, conversations, type Db, eq, members, ne, requireShopId, sessions, sql, users } from '@harbor/db'
import { emailConfigured } from '@harbor/env'
import { log } from '@harbor/log'
import { sendMail } from '@harbor/mail'
import { addTeammateBody, SHOP_ROLES, type ShopRole, type ShopTeammate } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import { type AuthEnv, appUrl, auth, invites, sendPasswordChanged } from '../auth.ts'
import { can } from '../authorize.ts'

/**
 * The current shop's team. People are shared across shops (one login, many shops), so everything here
 * changes membership of this shop only; a password can only be reset by someone who manages every shop
 * that person is in, so no shop can take over an account another shop relies on.
 */
export function teamRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()
  app.use('*', can('manage', 'Team'))

  const membership = (userId: string) =>
    db
      .select({ id: members.id, role: members.role })
      .from(members)
      .where(and(eq(members.userId, userId), eq(members.organizationId, requireShopId())))
      .then((rows) => rows[0])
  const ownerCount = () =>
    db.$count(members, and(eq(members.organizationId, requireShopId()), eq(members.role, 'owner')))

  app.get('/', async (c) => {
    const rows = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        image: users.image,
        role: members.role,
        joinedAt: members.createdAt,
        otherShops: sql<number>`(select count(*)::int from ${members} o where o.user_id = ${users.id}) - 1`,
      })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(eq(members.organizationId, requireShopId()))
      .orderBy(members.createdAt)
    return c.json(
      rows.map(
        (r): ShopTeammate => ({
          ...r,
          role: r.role as ShopRole,
          joinedAt: r.joinedAt.toISOString(),
          you: r.id === c.get('user').id,
        }),
      ),
    )
  })

  // Someone with an account joins as they are; someone new gets an account with the password given.
  app.post('/', zValidator('json', addTeammateBody), async (c) => {
    const { name, email, password, role } = c.req.valid('json')
    if (role === 'owner' && c.get('user').role !== 'owner')
      return c.json({ error: 'Only an owner can add owners' }, 403)
    let [person] = await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.email, email))
    const existing = Boolean(person)
    if (person && (await membership(person.id))) return c.json({ error: 'They are already on this team' }, 409)
    // With email set up and no password given, they get an invite link and choose their own.
    const invite = !person && !password && emailConfigured
    if (!person) {
      if (!password && !invite) {
        return c.json({ error: 'Set a password for their new account', code: 'NEEDS_PASSWORD' }, 400)
      }
      const created = await auth.api.createUser({
        body: { name, email, password: password ?? randomBytes(24).toString('base64url'), role: 'agent' },
      })
      person = { id: created.user.id, name }
      if (!invite) await db.update(users).set({ mustChangePassword: true }).where(eq(users.id, person.id))
    }
    await db
      .insert(members)
      .values({ id: randomUUID(), organizationId: requireShopId(), userId: person.id, role, createdAt: new Date() })
    const shop = c.get('shop')?.name ?? 'the shop'
    if (invite) {
      invites.set(email, shop)
      await auth.api.requestPasswordReset({ body: { email, redirectTo: `${appUrl}/reset-password` } })
    } else if (existing && emailConfigured) {
      // They already have an account: tell them where to find the new shop.
      await sendMail({
        to: email,
        from: shop,
        subject: `You've been added to ${shop}`,
        lines: [
          `Hi ${person.name.split(' ')[0] || 'there'},`,
          `You're now on ${shop}'s team. Sign in as usual and pick ${shop} from your shops.`,
        ],
        action: { label: 'Open the inbox', url: `${appUrl}/inbox` },
      }).catch((err) => log.error('[mail] added-to-shop email failed:', err))
    }
    return c.json({ id: person.id, created: Boolean(password), invited: invite }, 201)
  })

  app.patch('/:userId', zValidator('json', z.object({ role: z.enum(SHOP_ROLES) })), async (c) => {
    const userId = c.req.param('userId')
    const { role } = c.req.valid('json')
    if (userId === c.get('user').id) return c.json({ error: 'You cannot change your own role' }, 403)
    const target = await membership(userId)
    if (!target) return c.json({ error: 'Not on this team' }, 404)
    if ((role === 'owner' || target.role === 'owner') && c.get('user').role !== 'owner') {
      return c.json({ error: 'Only an owner can change who owns the shop' }, 403)
    }
    await db.update(members).set({ role }).where(eq(members.id, target.id))
    return c.json({ id: userId, role })
  })

  // Leaves their account and other shops alone; their open chats here go back to unassigned.
  app.delete('/:userId', async (c) => {
    const userId = c.req.param('userId')
    if (userId === c.get('user').id) return c.json({ error: 'You cannot remove yourself' }, 403)
    const target = await membership(userId)
    if (!target) return c.json({ error: 'Not on this team' }, 404)
    if (target.role === 'owner' && c.get('user').role !== 'owner')
      return c.json({ error: 'Only an owner can remove an owner' }, 403)
    if (target.role === 'owner' && (await ownerCount()) <= 1) return c.json({ error: 'A shop needs an owner' }, 409)
    await db.delete(members).where(eq(members.id, target.id))
    await db
      .update(conversations)
      .set({ assigneeUserId: null })
      .where(and(eq(conversations.assigneeUserId, userId), ne(conversations.status, 'resolved')))
    return c.json({ ok: true })
  })

  app.post('/:userId/password', zValidator('json', z.object({ password: z.string().min(10).max(128) })), async (c) => {
    const userId = c.req.param('userId')
    if (!(await membership(userId))) return c.json({ error: 'Not on this team' }, 404)
    // Every shop they are in must be one this person manages.
    const theirShops = await db.select({ shop: members.organizationId }).from(members).where(eq(members.userId, userId))
    const managed = new Set(
      c
        .get('shops')
        .filter((s) => s.role !== 'agent')
        .map((s) => s.id),
    )
    if (theirShops.some(({ shop }) => !managed.has(shop))) {
      return c.json({ error: 'They are also in a shop you do not manage, so only they can change their password' }, 403)
    }
    const [person] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId))
    if (person?.role === 'admin' && userId !== c.get('user').id) {
      return c.json({ error: 'The install admin changes their own password' }, 403)
    }
    const context = await auth.$context
    await context.internalAdapter.updatePassword(userId, await context.password.hash(c.req.valid('json').password))
    if (userId !== c.get('user').id)
      await db.update(users).set({ mustChangePassword: true }).where(eq(users.id, userId))
    // Signed out everywhere, so the old password's sessions end.
    await db.delete(sessions).where(eq(sessions.userId, userId))
    const [changed] = await db.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, userId))
    if (changed) await sendPasswordChanged(changed)
    return c.json({ ok: true })
  })

  return app
}
