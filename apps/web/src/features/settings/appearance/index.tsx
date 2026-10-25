import { Check, Monitor, Moon, Sun } from 'lucide-react'
import { fonts } from '@/config/fonts'
import { useFont } from '@/context/font-provider'
import { useTheme } from '@/context/theme-provider'
import { cn } from '@/lib/utils'
import { ContentSection } from '../components/content-section'

const themes = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
] as const

const fontLabel: Record<(typeof fonts)[number], string> = { inter: 'Inter', system: 'System font' }

/** A miniature of the app in one theme: sidebar, list rows and a panel. */
function ThemePreview({ dark }: { dark: boolean }) {
  return (
    <div className={cn('flex h-20 gap-1.5 rounded-md p-1.5', dark ? 'bg-[#121212]' : 'bg-[#f6f6f6]')}>
      <div className="flex w-1/4 flex-col gap-1 pt-1">
        {[0, 1, 2].map((i) => (
          <div key={i} className={cn('h-1.5 rounded-full', dark ? 'bg-white/15' : 'bg-black/10')} />
        ))}
      </div>
      <div
        className={cn(
          'flex flex-1 flex-col gap-1.5 rounded border p-1.5',
          dark ? 'border-white/10 bg-[#171717]' : 'border-black/5 bg-white',
        )}
      >
        <div className={cn('h-1.5 w-1/2 rounded-full', dark ? 'bg-white/25' : 'bg-black/20')} />
        <div className={cn('h-1.5 w-3/4 rounded-full', dark ? 'bg-white/10' : 'bg-black/8')} />
        <div className="ms-auto mt-auto h-3 w-1/3 rounded-full bg-[#D4441F]" />
      </div>
    </div>
  )
}

export function SettingsAppearance() {
  const { theme, setTheme } = useTheme()
  const { font, setFont } = useFont()

  return (
    <ContentSection title="Appearance" desc="How the app looks on this device. Changes apply right away.">
      <div className="flex flex-col gap-8">
        <fieldset>
          <legend className="mb-3 text-[13px] font-medium">Theme</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {themes.map((t) => {
              const selected = theme === t.value
              return (
                <label
                  key={t.value}
                  className={cn(
                    'flex cursor-pointer flex-col gap-2 rounded-lg border p-2 transition-colors hover:bg-accent/50 has-focus-visible:ring-2 has-focus-visible:ring-ring',
                    selected && 'border-primary ring-1 ring-primary',
                  )}
                >
                  <input
                    type="radio"
                    name="theme"
                    value={t.value}
                    checked={selected}
                    onChange={() => setTheme(t.value)}
                    className="sr-only"
                  />
                  {t.value === 'system' ? (
                    <div className="grid grid-cols-2 gap-1">
                      <ThemePreview dark={false} />
                      <ThemePreview dark />
                    </div>
                  ) : (
                    <ThemePreview dark={t.value === 'dark'} />
                  )}
                  <span className="flex items-center gap-1.5 px-0.5 text-[13px]">
                    <t.icon className="size-3.5 text-muted-foreground" />
                    {t.label}
                    {selected && <Check className="ms-auto size-3.5 text-primary" />}
                  </span>
                </label>
              )
            })}
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-3 text-[13px] font-medium">Font</legend>
          <div className="flex flex-wrap gap-2">
            {fonts.map((f) => (
              <label
                key={f}
                className={cn(
                  `font-${f}`,
                  'flex h-9 cursor-pointer items-center gap-2 rounded-md border px-3 text-[13px] transition-colors hover:bg-accent/50 has-focus-visible:ring-2 has-focus-visible:ring-ring',
                  font === f && 'border-primary ring-1 ring-primary',
                )}
              >
                <input
                  type="radio"
                  name="font"
                  value={f}
                  checked={font === f}
                  onChange={() => setFont(f)}
                  className="sr-only"
                />
                {fontLabel[f]}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </ContentSection>
  )
}
