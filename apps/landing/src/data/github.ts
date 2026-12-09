import { site } from '../site'

// The repo's star count, read once at build time; null when GitHub can't be reached or the repo is private.
async function read(): Promise<number | null> {
  try {
    const res = await fetch(site.github.replace('https://github.com/', 'https://api.github.com/repos/'), { signal: AbortSignal.timeout(4000) })
    if (!res.ok) return null
    const { stargazers_count } = (await res.json()) as { stargazers_count: number }
    return stargazers_count
  } catch {
    return null
  }
}

const count = await read()
export const stars = count === null ? null : count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count)
