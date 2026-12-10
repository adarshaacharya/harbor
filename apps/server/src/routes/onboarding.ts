import {
  aiModelReady,
  aiPhotoReady,
  aiSettings,
  clearAiSettingsCache,
  type Db,
  getAiSettings,
  getWorkspace,
  inboxes,
  members,
  paymentMethods,
  products,
  sql,
  workspaceSettings,
} from '@harbor/db'
import { ONBOARDING_STEPS, type OnboardingStatus } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'
import { SourceError } from '../knowledge-files.ts'
import { readSite } from '../site-reader.ts'

/** Each step is done when its data exists, so setup done elsewhere (Settings, another tab) counts too. */
export async function onboardingStatus(db: Db): Promise<OnboardingStatus> {
  const [workspace, ai, [counts]] = await Promise.all([
    getWorkspace(db),
    getAiSettings(db),
    db
      .select({
        products: sql<number>`(select count(*) from ${products})::int`,
        payments: sql<number>`(select count(*) from ${paymentMethods} where ${paymentMethods.enabled})::int`,
        channels: sql<number>`(select count(*) from ${inboxes} where ${inboxes.config}->>'disconnectedAt' is null)::int`,
        team: sql<number>`(select count(*) from ${members} where ${members.organizationId} = current_setting('app.shop_id', true))::int`,
      })
      .from(sql`(select 1) as one`),
  ])
  const business = ai.business
  return {
    done: {
      // Signed in means the account exists; the photo and name are optional to change.
      you: true,
      shop: Boolean(business.category?.trim()),
      // Payment ways come from the Payments page; older shops may have only typed them.
      selling: Boolean(business.delivery?.trim() && ((counts?.payments ?? 0) > 0 || business.payments?.trim())),
      ai: aiModelReady(ai) && aiPhotoReady(ai),
      products: (counts?.products ?? 0) > 0,
      channel: (counts?.channels ?? 0) > 0,
      try: Boolean(workspace.onboarding.triedAt),
      tailor: Boolean(workspace.onboarding.tailoredAt),
      team: Boolean(workspace.onboarding.teamAt) || (counts?.team ?? 0) > 1,
      live: Boolean(workspace.onboarding.completedAt),
    },
    completed: Boolean(workspace.onboarding.completedAt),
  }
}

/** Notes that the test chat answered, the "Try it" step. */
export async function markTried(db: Db) {
  const { onboarding } = await getWorkspace(db)
  if (onboarding.triedAt) return
  await db.update(workspaceSettings).set({ onboarding: { ...onboarding, triedAt: new Date().toISOString() } })
}

/** Notes that the owner went through the setup agent's suggestions, the "Tailor your AI" step. */
export async function markTailored(db: Db) {
  const { onboarding } = await getWorkspace(db)
  if (onboarding.tailoredAt) return
  await db.update(workspaceSettings).set({ onboarding: { ...onboarding, tailoredAt: new Date().toISOString() } })
}

export function onboardingRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', async (c) => c.json(await onboardingStatus(db)))

  // Teammates are optional: moving past the step counts, with or without adding anyone.
  // "Your website": read the shop's site, keep its useful pages as knowledge, and say what store it runs on.
  app.post(
    '/site',
    can('update', 'Workspace'),
    zValidator('json', z.object({ url: z.string().trim().min(4).max(300) })),
    async (c) => {
      try {
        return c.json(await readSite(db, c.req.valid('json').url, c.get('user').id))
      } catch (err) {
        if (err instanceof SourceError) return c.json({ error: err.message }, 422)
        throw err
      }
    },
  )

  app.post('/team', can('update', 'Workspace'), async (c) => {
    const { onboarding } = await getWorkspace(db)
    if (!onboarding.teamAt) {
      await db.update(workspaceSettings).set({ onboarding: { ...onboarding, teamAt: new Date().toISOString() } })
    }
    return c.json(await onboardingStatus(db))
  })

  // The setup agent's suggestions are optional: skipping them counts.
  app.post('/tailor', can('update', 'Workspace'), async (c) => {
    await markTailored(db)
    return c.json(await onboardingStatus(db))
  })

  // The last step: AI replies go on and the shop opens from now on. Every earlier step must be done; Try it,
  // Tailor and Team wait on Home's "Finish setup" card.
  app.post('/complete', can('update', 'Workspace'), async (c) => {
    const status = await onboardingStatus(db)
    const missing = ONBOARDING_STEPS.filter((step) => step !== 'live' && !status.done[step])
    if (missing.length) return c.json({ error: 'Finish the earlier steps first' }, 400)
    await db.update(aiSettings).set({ enabled: true })
    clearAiSettingsCache()
    const { onboarding } = await getWorkspace(db)
    await db.update(workspaceSettings).set({ onboarding: { ...onboarding, completedAt: new Date().toISOString() } })
    return c.json(await onboardingStatus(db))
  })

  return app
}
