import { type Db, openLink } from '@harbor/db'
import { Hono } from 'hono'

// Apps fetch every link sent in a chat to show its preview; those fetches aren't the customer opening it.
export const NOT_A_PERSON =
  /bot|crawl|spider|preview|facebookexternalhit|whatsapp|telegram|slack|discord|skype|viber|headless|curl|wget|python|okhttp|go-http/i

/** Short links sent to customers (PUBLIC_URL/l/<code>): counts the open, then goes to the link as written. */
export function linkRoutes({ db }: { db: Db }) {
  const app = new Hono()
  app.get('/:code', async (c) => {
    const agent = c.req.header('user-agent') ?? ''
    const url = await openLink(db, c.req.param('code'), {
      count: c.req.method === 'GET' && !NOT_A_PERSON.test(agent) && agent !== '',
    })
    if (!url) return c.text('This link no longer works.', 404)
    c.header('Cache-Control', 'no-store')
    c.header('X-Robots-Tag', 'noindex')
    return c.redirect(url, 302)
  })
  return app
}
