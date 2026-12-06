// `pnpm dev`: runs every app's dev task through turbo, then prints one list of addresses
// once the app and the API answer, so the links don't get lost in the logs.
import { spawn } from 'node:child_process'
import { connect } from 'node:net'
import { styleText } from 'node:util'

try {
  process.loadEnvFile(new URL('../.env', import.meta.url))
} catch {}
// biome-ignore lint/suspicious/noUndeclaredEnvVars: a launcher, not a turbo task; reads the API port the server uses.
const apiPort = Number(process.env.PORT) || 3000

// Started by `pnpm dev`.
const running = [
  { name: 'App', port: 5173, url: 'http://localhost:5173', wait: true },
  { name: 'API', port: apiPort, url: `http://localhost:${apiPort}`, wait: true },
  { name: 'Sandbox', port: 8790, url: 'http://127.0.0.1:8790' },
  { name: 'Website', port: 4322, url: 'http://localhost:4322' },
]
// Started on their own; listed with the command that starts them.
const extra = [
  { name: 'Studio', port: 4100, url: 'http://localhost:4100', cmd: 'pnpm studio' },
  { name: 'Docs', port: 4321, url: 'http://localhost:4321', cmd: 'pnpm docs' },
]

const turbo = spawn('turbo', ['run', 'dev', ...process.argv.slice(2)], { stdio: 'inherit' })
turbo.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => turbo.kill(sig))

const isUp = (port) =>
  new Promise((resolve) => {
    const socket = connect({ port, host: 'localhost' })
    socket.setTimeout(500)
    const done = (up) => {
      socket.destroy()
      resolve(up)
    }
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
    socket.once('timeout', () => done(false))
  })

const row = (name, url, note = '') =>
  `  ${name.padEnd(10)}${styleText('cyan', url.padEnd(26))}${styleText('dim', note)}`

async function banner() {
  const up = await Promise.all([...running, ...extra].map((s) => isUp(s.port)))
  const live = new Set([...running, ...extra].filter((_, i) => up[i]))
  const lines = [
    '',
    styleText('bold', '  Omnichannel is running'),
    '',
    ...running.map((s) => row(s.name, s.url, live.has(s) ? '' : 'not up yet')),
    ...extra.filter((s) => live.has(s)).map((s) => row(s.name, s.url)),
  ]
  const off = extra.filter((s) => !live.has(s))
  if (off.length) lines.push('', styleText('dim', '  Also available'), ...off.map((s) => row(s.name, s.url, s.cmd)))
  console.log(`${lines.join('\n')}\n`)
}

// Print once the app and the API answer, or after a minute with whatever is up.
const started = Date.now()
let checking = false
const timer = setInterval(async () => {
  if (checking) return
  checking = true
  const ready = (await Promise.all(running.filter((s) => s.wait).map((s) => isUp(s.port)))).every(Boolean)
  checking = false
  if (!ready && Date.now() - started < 60_000) return
  clearInterval(timer)
  await banner()
}, 1000)
