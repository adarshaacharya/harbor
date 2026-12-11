import type { Db } from '@harbor/db'
import type { Hono } from 'hono'
import type { PgBoss } from 'pg-boss'
import { abilityRoutes } from './routes/abilities.ts'
import { agentRoutes } from './routes/agents.ts'
import { aiRoutes } from './routes/ai.ts'
import { aiDayRoutes } from './routes/ai-day.ts'
import { aiToolRoutes } from './routes/ai-tools.ts'
import { apiRoutes } from './routes/api.ts'
import { approvalRoutes } from './routes/approvals.ts'
import { artifactRoutes } from './routes/artifacts.ts'
import { bookingRoutes } from './routes/bookings.ts'
import { broadcastRoutes } from './routes/broadcasts.ts'
import { cannedRoutes } from './routes/canned.ts'
import { catalogRoutes } from './routes/catalog.ts'
import { changeRoutes } from './routes/changes.ts'
import { chatLinkRoutes } from './routes/chat-links.ts'
import { commentRoutes } from './routes/comments.ts'
import { connectorRoutes } from './routes/connectors.ts'
import { contactRoutes } from './routes/contacts.ts'
import { courierRoutes } from './routes/couriers.ts'
import { customerFieldRoutes } from './routes/customer-fields.ts'
import { discountRoutes } from './routes/discounts.ts'
import { discoveryRoutes } from './routes/discovery.ts'
import { goalRoutes } from './routes/goals.ts'
import { inboxRoutes } from './routes/inboxes.ts'
import { knowledgeRoutes } from './routes/knowledge.ts'
import { labelRoutes } from './routes/labels.ts'
import { learningRoutes } from './routes/learning.ts'
import { libraryRoutes } from './routes/library.ts'
import { apiTokenRoutes } from './routes/mcp.ts'
import { meRoutes } from './routes/me.ts'
import { moneyRoutes } from './routes/money.ts'
import { notificationRoutes } from './routes/notifications.ts'
import { onboardingRoutes } from './routes/onboarding.ts'
import { orderRoutes } from './routes/orders.ts'
import { outgoingWebhookRoutes } from './routes/outgoing-webhooks.ts'
import { paymentRoutes } from './routes/payments.ts'
import { playbookRoutes } from './routes/playbooks.ts'
import { postRoutes } from './routes/posts.ts'
import { productRoutes } from './routes/products.ts'
import { purchaseOrderRoutes } from './routes/purchase-orders.ts'
import { pushRoutes } from './routes/push.ts'
import { qualityRoutes } from './routes/quality.ts'
import { questionRoutes } from './routes/questions.ts'
import { reportRoutes } from './routes/reports.ts'
import { returnRoutes } from './routes/returns.ts'
import { revisionRoutes } from './routes/revisions.ts'
import { routineRoutes } from './routes/routines.ts'
import { salePageRoutes } from './routes/sale-pages.ts'
import { savedReportRoutes } from './routes/saved-reports.ts'
import { secretRoutes } from './routes/secrets.ts'
import { securityRoutes } from './routes/security.ts'
import { shopRoutes } from './routes/shops.ts'
import { supplierRoutes } from './routes/suppliers.ts'
import { systemRoutes } from './routes/system.ts'
import { targetRoutes } from './routes/targets.ts'
import { teamRoutes } from './routes/team.ts'
import { telegramRoutes } from './routes/telegram.ts'
import { templateRoutes } from './routes/templates.ts'
import { todayRoutes } from './routes/today.ts'
import { trendsRoutes } from './routes/trends.ts'
import { uploadRoutes } from './routes/uploads.ts'
import { workspaceRoutes } from './routes/workspace.ts'

/**
 * The signed-in shop's API: every page's data and buttons, under /api (the caller has already checked the session
 * and picked the shop). Its own function so the button-to-chat check (shop-routes.test.ts) can list every route.
 */
export function mountShopRoutes(app: Hono, { db, boss }: { db: Db; boss: PgBoss }) {
  app.route('/api/shops', shopRoutes({ db }))
  app.route('/api/team', teamRoutes({ db }))
  app.route('/api/me', meRoutes({ db }))
  app.route('/api/secrets', secretRoutes({ db }))
  app.route('/api/security', securityRoutes({ db }))
  app.route('/api/ai-day', aiDayRoutes({ db }))
  app.route('/api/today', todayRoutes({ db }))
  app.route('/api/bookings', bookingRoutes({ db }))
  app.route('/api/agents', agentRoutes({ db }))
  app.route('/api/abilities', abilityRoutes({ db }))
  app.route('/api/library', libraryRoutes())
  app.route('/api/discovery', discoveryRoutes({ db }))
  app.route('/api/artifacts', artifactRoutes({ db, boss }))
  app.route('/api/system', systemRoutes({ db }))
  app.route('/api/goals', goalRoutes({ db }))
  app.route('/api/questions', questionRoutes({ db, boss }))
  app.route('/api/learning', learningRoutes({ db }))
  app.route('/api/routines', routineRoutes({ db }))
  // Outgoing: where the shop sends its events. (Incoming channel webhooks live under /webhooks.)
  app.route('/api/webhooks', outgoingWebhookRoutes({ db, boss }))
  app.route('/api/approvals', approvalRoutes({ db, boss }))
  app.route('/api/returns', returnRoutes({ db, boss }))
  app.route('/api/agent-tokens', apiTokenRoutes({ db }))
  app.route('/api/telegram', telegramRoutes({ db }))
  app.route('/api', apiRoutes({ db, boss }))
  app.route('/api/products', productRoutes({ db }))
  app.route('/api/changes', changeRoutes({ db }))
  app.route('/api/revisions', revisionRoutes({ db }))
  app.route('/api/contacts', contactRoutes({ db }))
  app.route('/api/inboxes', inboxRoutes({ db }))
  app.route('/api/orders', orderRoutes({ db, boss }))
  app.route('/api/labels', labelRoutes({ db }))
  app.route('/api/customer-fields', customerFieldRoutes({ db }))
  app.route('/api/suppliers', supplierRoutes({ db }))
  app.route('/api/discounts', discountRoutes({ db }))
  app.route('/api/chat-links', chatLinkRoutes({ db }))
  app.route('/api/sale-pages', salePageRoutes({ db }))
  app.route('/api/targets', targetRoutes({ db }))
  app.route('/api/purchase-orders', purchaseOrderRoutes({ db }))
  app.route('/api/canned-responses', cannedRoutes({ db }))
  app.route('/api/workspace', workspaceRoutes({ db }))
  app.route('/api/onboarding', onboardingRoutes({ db }))
  app.route('/api/notifications', notificationRoutes({ db }))
  app.route('/api/broadcasts', broadcastRoutes({ db, boss }))
  app.route('/api/reports/saved', savedReportRoutes({ db }))
  app.route('/api/reports', reportRoutes({ db }))
  app.route('/api/money', moneyRoutes({ db }))
  app.route('/api/trends', trendsRoutes({ db }))
  app.route('/api/ai', aiRoutes({ db }))
  app.route('/api/ai-tools', aiToolRoutes({ db }))
  app.route('/api/connectors', connectorRoutes({ db }))
  app.route('/api/catalog-source', catalogRoutes({ db, boss }))
  app.route('/api/knowledge', knowledgeRoutes({ db }))
  app.route('/api/quality', qualityRoutes({ db }))
  app.route('/api/push', pushRoutes({ db }))
  app.route('/api/payments', paymentRoutes({ db }))
  app.route('/api/couriers', courierRoutes({ db }))
  app.route('/api/posts', postRoutes({ db }))
  app.route('/api/playbooks', playbookRoutes({ db }))
  app.route('/api/comments', commentRoutes({ db }))
  app.route('/api/templates', templateRoutes({ db }))
  app.route('/api/uploads', uploadRoutes())
}
