/**
 * The shop's own colour, used as the app's one accent (main buttons, focus, charts). Red is kept for problems and
 * indigo for the AI, so a colour too close to our red is refused; text on it is white or near-black, whichever reads.
 */
export const BRAND_COLORS = [
  { hex: '#8a1c3c', label: 'Maroon' },
  { hex: '#1f6f5c', label: 'Forest' },
  { hex: '#1d5f8a', label: 'Ocean' },
  { hex: '#6b2d6b', label: 'Plum' },
  { hex: '#8a5a14', label: 'Ochre' },
  { hex: '#3f4a1e', label: 'Olive' },
] as const

const channels = (hex: string) =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]

function hsl(hex: string) {
  const [r, g, b] = channels(hex)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (!d) return { h: 0, s: 0, l }
  const s = d / (1 - Math.abs(2 * l - 1))
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: (h * 60 + 360) % 360, s, l }
}

const toHex = (h: number, s: number, l: number) => {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const [r, g, b] =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x]
  return `#${[r, g, b]
    .map((v) =>
      Math.round((v + m) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}

const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** Too close to the red that means a problem: a saturated colour with a hue near it. */
export function tooRed(hex: string) {
  const { h, s } = hsl(hex)
  const fromRed = Math.min(Math.abs(h - 9), 360 - Math.abs(h - 9))
  return s > 0.4 && fromRed < 25
}

const INK = '#17171a'
const PAPER = '#ffffff'

/**
 * The accent and the text on it, for light and dark mode. Dark mode lightens it until it stands out on the dark
 * background; text is whichever of white or near-black reads better.
 */
export function brandAccent(hex: string) {
  const { h, s, l } = hsl(hex)
  const dark = toHex(h, Math.min(s, 0.75), Math.max(l, 0.68))
  const on = (bg: string) => (contrast(bg, PAPER) >= contrast(bg, INK) ? PAPER : INK)
  return { light: { bg: hex, fg: on(hex) }, dark: { bg: dark, fg: on(dark) } }
}
