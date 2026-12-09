import { brandAccent } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { workspaceQuery } from '@/lib/api'

/**
 * The shop's own colour as the app's accent (main buttons, switches, focus rings, the first chart colour), in light
 * and dark mode. Without one the app stays ink. Red and the AI's indigo are untouched, so they keep their meaning.
 */
export function ShopColor() {
  const { data } = useQuery(workspaceQuery)
  if (!data?.brandColor) return null
  const { light, dark } = brandAccent(data.brandColor)
  const vars = (c: { bg: string; fg: string }) =>
    `--primary:${c.bg};--primary-foreground:${c.fg};--ring:color-mix(in oklab, ${c.bg} 35%, transparent);--chart-1:${c.bg};`
  return <style>{`:root{${vars(light)}}.dark{${vars(dark)}}`}</style>
}
