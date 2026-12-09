import { POST_RULES } from '@harbor/shared'
import { Hono } from 'hono'
import { html, raw } from 'hono/html'

/**
 * Free tools any shop can use without an account (Yavendió's free tools page): a WhatsApp order link to put in a bio
 * or on a poster, and a caption checker with each app's limits (the same rules the post composer checks). All in the
 * browser: nothing typed here is sent anywhere.
 */
const limits = JSON.stringify(
  Object.fromEntries(
    Object.entries(POST_RULES).map(([k, r]) => [
      k,
      { label: r.label, max: r.maxCaption ?? null, tags: r.maxHashtags ?? null },
    ]),
  ),
)

const page = html`<!doctype html>
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>Free tools for small shops</title>
      <meta name="description" content="A WhatsApp order link and a caption checker for Instagram, Facebook and Telegram. Free, no sign-up." />
      <style>
        :root { --fg:#171717; --muted:#6b6b6b; --line:#ececec; --bg:#fafaf9; }
        * { box-sizing: border-box; }
        body { margin:0; font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; color:var(--fg); background:var(--bg); }
        .wrap { max-width:640px; margin:0 auto; padding:32px 16px 64px; display:grid; gap:20px; }
        h1 { font-size:22px; margin:0; letter-spacing:-0.01em; }
        h2 { font-size:16px; margin:0 0 10px; }
        p { margin:0; color:var(--muted); }
        section { background:#fff; border:1px solid var(--line); border-radius:14px; padding:16px; display:grid; gap:10px; }
        label { display:grid; gap:4px; font-size:13px; color:var(--muted); }
        input, textarea { font:inherit; color:var(--fg); border:1px solid var(--line); border-radius:10px; padding:9px 11px; width:100%; }
        textarea { min-height:110px; resize:vertical; }
        output { display:block; font-size:13px; word-break:break-all; }
        a.link { color:#128C7E; }
        .row { display:flex; gap:8px; flex-wrap:wrap; font-size:13px; }
        .row span { border:1px solid var(--line); border-radius:999px; padding:3px 10px; }
        .over { color:#a12a2a; border-color:#f3c7c7 !important; }
      </style>
    </head>
    <body>
      <main class="wrap">
        <div>
          <h1>Free tools for small shops</h1>
          <p>No sign-up. Nothing you type leaves your browser.</p>
        </div>
        <section aria-labelledby="wa">
          <h2 id="wa">WhatsApp order link</h2>
          <label>Your WhatsApp number, with country code <input id="phone" inputmode="tel" placeholder="+977 98XXXXXXXX" /></label>
          <label>Message it starts with <input id="msg" value="Hi! I’d like to order" /></label>
          <output id="walink" aria-live="polite">Type your number.</output>
        </section>
        <section aria-labelledby="cap">
          <h2 id="cap">Caption checker</h2>
          <label>Caption <textarea id="caption" placeholder="Paste your post’s words"></textarea></label>
          <div class="row" id="counts" aria-live="polite"></div>
        </section>
      </main>
      <script>
        ${raw(`
        const LIMITS = ${limits};
        const $ = (id) => document.getElementById(id);
        function wa() {
          const digits = $('phone').value.replace(/\\D/g, '');
          const out = $('walink');
          if (digits.length < 8) { out.textContent = 'Type your number.'; return; }
          const url = 'https://wa.me/' + digits + ($('msg').value.trim() ? '?text=' + encodeURIComponent($('msg').value.trim()) : '');
          out.innerHTML = '';
          const a = document.createElement('a');
          a.className = 'link'; a.href = url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = url;
          out.append(a);
        }
        function caption() {
          const text = $('caption').value;
          const tags = (text.match(/#[\\p{L}\\p{N}_]+/gu) || []).length;
          const row = $('counts'); row.innerHTML = '';
          for (const k of Object.keys(LIMITS)) {
            const l = LIMITS[k];
            const over = (l.max && text.length > l.max) || (l.tags && tags > l.tags);
            const s = document.createElement('span');
            if (over) s.className = 'over';
            s.textContent = l.label + ': ' + text.length + (l.max ? ' / ' + l.max : '') + (l.tags ? ' · ' + tags + ' / ' + l.tags + ' hashtags' : '');
            row.append(s);
          }
        }
        $('phone').addEventListener('input', wa); $('msg').addEventListener('input', wa);
        $('caption').addEventListener('input', caption); caption();
        `)}
      </script>
    </body>
  </html>`

export function toolRoutes() {
  const app = new Hono()
  app.get('/', (c) => c.html(page))
  return app
}
