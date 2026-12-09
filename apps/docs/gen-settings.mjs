// Writes the self-hosting settings reference from .env.example, so the docs always match the file people copy.
// Sections are the "# ── Name ──" lines; each setting's description is the comment above it.
import { readFileSync, writeFileSync } from 'node:fs'

const lines = readFileSync(new URL('../../.env.example', import.meta.url), 'utf8').split('\n')
const sections = []
let notes = []
for (const raw of lines) {
  const line = raw.trim()
  const heading = line.match(/^#\s*──\s*(.+?)\s*─+/)
  if (heading) {
    sections.push({ name: heading[1], rows: [] })
    notes = []
    continue
  }
  const setting = line.match(/^(#\s*)?([A-Z][A-Z0-9_]+)=(.*)$/)
  if (setting && sections.length) {
    const [, commented, name, value] = setting
    sections.at(-1).rows.push({ name, value: value.trim(), optional: Boolean(commented), note: notes.join(' ') })
    notes = []
    continue
  }
  if (line.startsWith('#')) notes.push(line.replace(/^#\s?/, ''))
  else notes = []
}

const cell = (s) => s.replaceAll('|', '\\|')
const out = [
  '---',
  'title: Settings reference',
  'description: Every setting in .env, what it does and whether you need it.',
  '---',
  '',
  'These live in `.env` (or your host’s variables) and apply to the whole install. The app checks them when it starts and says exactly what is missing. Anything one shop sets up (AI keys, channels, payments) is entered in that shop’s Settings instead, never here.',
  '',
  ':::note',
  'This page is generated from `.env.example`. Run `pnpm --filter @harbor/docs gen:settings` after changing that file.',
  ':::',
  '',
]
for (const s of sections) {
  out.push(`## ${s.name}`, '', '| Setting | What it does | Example or default |', '| --- | --- | --- |')
  for (const r of s.rows) {
    const example = r.value ? `\`${cell(r.value)}\`` : r.optional ? '' : '—'
    out.push(`| \`${r.name}\` | ${cell(r.note) || ' '} | ${example} |`)
  }
  out.push('')
}
writeFileSync(new URL('./src/content/docs/self-host/settings.md', import.meta.url), out.join('\n'))
console.log(`settings.md: ${sections.reduce((n, s) => n + s.rows.length, 0)} settings in ${sections.length} sections`)
