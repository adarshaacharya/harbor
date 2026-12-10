import { Fragment, type ReactNode } from 'react'
import { ClaudeCodeIcon, CopilotIcon, CursorIcon, McpIcon, WindsurfIcon } from '@/assets/brand-icons'
import claudeLogo from '@/assets/brands/claude.svg'
import geminiLogo from '@/assets/brands/gemini.svg'
import openaiLogo from '@/assets/brands/openai.svg'
import { AppMark, CopyBlock } from './parts'

/**
 * The AI apps that can use the shop over its MCP address, each with that app's own setup. Steps follow each app's
 * official docs as checked on 2026-12-10 (sources in `docs`); re-check them when an app changes its menus.
 */

export type ClientContext = {
  /** The shop's MCP address. */
  url: string
  shop: string
  /** A short name for the server inside the app, e.g. "my-shop". */
  name: string
}

export type AiClient = {
  key: string
  name: string
  /** One line under the name: where it runs, or who can use it. */
  line: string
  title?: string
  mark: ReactNode
  /** Matches the name an app signs in with, so the card shows it as connected. */
  match?: RegExp
  /** Runs on the app maker's servers, so it can only reach a shop on a public web address. */
  cloud: boolean
  /** A one-click install the app offers. */
  open?: (c: ClientContext) => { label: string; href: string }
  steps: (c: ClientContext) => ReactNode[]
  docs?: string
}

const SIGN_IN = (
  <span>
    Sign in here when asked, pick the shop and click <b>Allow</b>. Tick <b>Allow changes</b> only if it should make
    changes too.
  </span>
)

const Address = ({ url }: { url: string }) => <CopyBlock text={url} what="Address" />

const img = (src: string, invert = false) => <img src={src} alt="" className={invert ? 'dark:invert' : undefined} />

/** Unicode-safe base64, for Cursor's install link. */
const base64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)))

export const AI_CLIENTS: AiClient[] = [
  {
    key: 'chatgpt',
    name: 'ChatGPT',
    line: 'Business and Enterprise plans',
    mark: <AppMark>{img(openaiLogo, true)}</AppMark>,
    match: /chatgpt/i,
    cloud: true,
    docs: 'https://help.openai.com/en/articles/12584461',
    steps: ({ url }) => [
      <span key="1">
        In ChatGPT open <b>Plugins</b>, click <b>+</b> and choose <b>Add custom MCP server</b>.
      </span>,
      <Fragment key="2">
        <span>
          Name it after your shop and paste this under <b>Connection</b>:
        </span>
        <Address url={url} />
      </Fragment>,
      <span key="3">
        Choose <b>OAuth</b>, then <b>I understand and want to continue</b> and <b>Create as a plugin</b>.
      </span>,
      SIGN_IN,
      <span key="5">
        In a chat, type <b>@</b> and pick your shop.
      </span>,
    ],
  },
  {
    key: 'claude',
    name: 'Claude',
    line: 'Web, desktop and phone',
    mark: <AppMark>{img(claudeLogo)}</AppMark>,
    // Claude Code signs in as "Claude Code"; it has its own card.
    match: /claude(?![\s-]*code)/i,
    cloud: true,
    docs: 'https://claude.com/docs/connectors/custom/add-unlisted',
    open: ({ url, shop }) => ({
      label: 'Add to Claude',
      href: `https://claude.ai/customize/connectors?${new URLSearchParams({
        modal: 'add-custom-connector',
        connectorName: shop,
        connectorUrl: url,
      })}`,
    }),
    steps: ({ url }) => [
      <span key="1">
        Click <b>Add to Claude</b>. Claude opens <b>Add custom connector</b> with your shop filled in.
      </span>,
      <span key="2">
        Click <b>Add</b>, then <b>Connect</b>.
      </span>,
      SIGN_IN,
      <Fragment key="4">
        <span>
          On a Team or Enterprise plan, an owner adds it once in <b>Organization settings → Connectors</b> with:
        </span>
        <Address url={url} />
      </Fragment>,
    ],
  },
  {
    key: 'claude-code',
    name: 'Claude Code',
    line: 'In your terminal',
    mark: (
      <AppMark className="text-[#D97757]">
        <ClaudeCodeIcon />
      </AppMark>
    ),
    match: /claude[\s-]*code/i,
    cloud: false,
    docs: 'https://code.claude.com/docs/en/mcp',
    steps: ({ url, name }) => [
      <Fragment key="1">
        <span>Run this once:</span>
        <CopyBlock text={`claude mcp add --transport http --scope user ${name} ${url}`} what="Command" />
      </Fragment>,
      <span key="2">
        In Claude Code, type <code className="font-mono text-xs">/mcp</code>, pick <b>{name}</b> and sign in.
      </span>,
      SIGN_IN,
    ],
  },
  {
    key: 'codex',
    name: 'Codex',
    line: 'In your terminal or code editor',
    mark: <AppMark>{img(openaiLogo, true)}</AppMark>,
    match: /codex/i,
    cloud: false,
    docs: 'https://learn.chatgpt.com/docs/extend/mcp?surface=cli',
    steps: ({ url, name }) => [
      <Fragment key="1">
        <span>Run these:</span>
        <CopyBlock text={`codex mcp add ${name} --url ${url}\ncodex mcp login ${name}`} what="Commands" />
      </Fragment>,
      SIGN_IN,
      <span key="3">
        In the code editor instead: <b>⚙ → MCP servers → Add server</b>, choose <b>Streamable HTTP</b>, paste the
        address, then <b>Authenticate</b>.
      </span>,
    ],
  },
  {
    key: 'gemini',
    name: 'Gemini',
    line: 'Web and phone',
    mark: <AppMark>{img(geminiLogo)}</AppMark>,
    match: /gemini|antigravity/i,
    cloud: true,
    docs: 'https://support.google.com/gemini/answer/17209137',
    steps: ({ url, name }) => [
      <span key="1">
        On gemini.google.com open <b>Settings → Connected Apps</b> and click <b>Add a custom app</b>.
      </span>,
      <Fragment key="2">
        <span>
          Paste this, then click <b>Next</b>:
        </span>
        <Address url={url} />
      </Fragment>,
      SIGN_IN,
      <span key="4">
        In a chat, type <b>@</b> and pick your shop. For now Google allows this on personal accounts in the US.
      </span>,
      <Fragment key="5">
        <span>
          In Antigravity, Google’s coding app, run this, then sign in from{' '}
          <code className="font-mono text-xs">/mcp</code>:
        </span>
        <CopyBlock text={`agy mcp add --type http ${name} ${url}`} what="Command" />
      </Fragment>,
    ],
  },
  {
    key: 'cursor',
    name: 'Cursor',
    line: 'Code editor, now Grok Build',
    mark: (
      <AppMark>
        <CursorIcon />
      </AppMark>
    ),
    match: /cursor|grok/i,
    cloud: false,
    docs: 'https://docs.grok.com/build/agents-window/mcp',
    open: ({ url, name }) => ({
      label: 'Add to Cursor',
      href: `cursor://anysphere.cursor-deeplink/mcp/install?${new URLSearchParams({
        name,
        config: base64(JSON.stringify({ url })),
      })}`,
    }),
    steps: ({ url, name }) => [
      <span key="1">
        Click <b>Add to Cursor</b> and confirm <b>Install</b>.
      </span>,
      <span key="2">
        In its MCP settings, click <b>Connect</b> next to <b>{name}</b>.
      </span>,
      SIGN_IN,
      <Fragment key="4">
        <span>
          Link didn’t open? Add this to <code className="font-mono text-xs">~/.cursor/mcp.json</code>:
        </span>
        <CopyBlock text={JSON.stringify({ mcpServers: { [name]: { url } } }, null, 2)} what="Settings" />
      </Fragment>,
    ],
  },
  {
    key: 'vscode',
    name: 'GitHub Copilot',
    line: 'In VS Code',
    mark: (
      <AppMark>
        <CopilotIcon />
      </AppMark>
    ),
    match: /visual studio code|vs\s?code|copilot/i,
    cloud: false,
    docs: 'https://code.visualstudio.com/docs/agents/reference/mcp-configuration',
    open: ({ url, name }) => ({
      label: 'Add to VS Code',
      href: `https://vscode.dev/redirect?url=${encodeURIComponent(
        `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name, type: 'http', url }))}`,
      )}`,
    }),
    steps: ({ url, name }) => [
      <span key="1">
        Click <b>Add to VS Code</b> and choose <b>Install</b>.
      </span>,
      SIGN_IN,
      <span key="3">
        In Copilot Chat, switch to <b>Agent</b> and ask about your shop.
      </span>,
      <Fragment key="4">
        <span>
          Or run <b>MCP: Add Server</b>, or add this to <code className="font-mono text-xs">mcp.json</code>:
        </span>
        <CopyBlock text={JSON.stringify({ servers: { [name]: { type: 'http', url } } }, null, 2)} what="Settings" />
      </Fragment>,
    ],
  },
  {
    key: 'windsurf',
    name: 'Windsurf',
    line: 'Code editor, now Devin Desktop',
    mark: (
      <AppMark>
        <WindsurfIcon />
      </AppMark>
    ),
    match: /windsurf|devin|codeium/i,
    cloud: false,
    docs: 'https://docs.devin.ai/desktop/cascade/mcp',
    steps: ({ url, name }) => [
      <Fragment key="1">
        <span>
          Add this to <code className="font-mono text-xs">~/.config/devin/mcp_config.json</code>:
        </span>
        <CopyBlock
          text={JSON.stringify({ mcpServers: { [name]: { url, transport: 'http' } } }, null, 2)}
          what="Settings"
        />
      </Fragment>,
      <span key="2">
        Open <b>Customize → MCPs</b> and click <b>Authenticate</b> next to <b>{name}</b>.
      </span>,
      SIGN_IN,
    ],
  },
  {
    key: 'any',
    name: 'Any MCP app',
    title: 'Use your shop in any MCP app',
    line: 'Perplexity, Le Chat, Zed and more',
    mark: (
      <AppMark>
        <McpIcon />
      </AppMark>
    ),
    cloud: false,
    steps: ({ url }) => [
      <Fragment key="1">
        <span>
          In the app, add a custom connector or remote <b>MCP server</b> (Streamable HTTP) with this address:
        </span>
        <Address url={url} />
      </Fragment>,
      SIGN_IN,
      'App can’t sign in? Make a personal token below and send it as a Bearer token.',
    ],
  },
]
