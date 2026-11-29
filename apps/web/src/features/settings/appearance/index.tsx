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

const fontLabel: Record<(typeof fonts)[number], string> = { geist: 'Geist', system: 'System font' }

/** A miniature of the app in one theme: sidebar, list rows and a panel. */
function ThemePreview({ dark }: { dark: boolean }) {
  return (
    <div className={cn('flex h-21 gap-1.5 rounded-lg p-1.5', dark ? 'bg-[#111113]' : 'bg-[#f5f4f1]')}>
      <div className="flex w-4 flex-col items-center gap-1.5 pt-0.5">
        <div className="size-2.5 rounded-[3px] bg-[#E0552D]" />
        {[0, 1].map((i) => (
          <div key={i} className={cn('size-2 rounded-[3px]', dark ? 'bg-white/15' : 'bg-black/15')} />
        ))}
      </div>
      <div
        className={cn(
          'flex flex-1 flex-col gap-1.5 rounded-[5px] border p-1.75',
          dark ? 'border-white/7 bg-[#18181b]' : 'border-black/7 bg-white',
        )}
      >
        <div className={cn('h-1.5 w-1/2 rounded-full', dark ? 'bg-white/25' : 'bg-black/20')} />
        <div className={cn('h-1.5 w-3/4 rounded-full', dark ? 'bg-white/10' : 'bg-black/8')} />
        <div className={cn('ms-auto mt-auto h-3 w-1/3 rounded-[3px]', dark ? 'bg-[#f2f1ee]' : 'bg-[#17171a]')} />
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
          <legend className="mb-2.5 font-medium text-foreground">Theme</legend>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {themes.map((t) => {
              const selected = theme === t.value
              return (
                <label
                  key={t.value}
                  className={cn(
                    'flex cursor-pointer flex-col gap-2 rounded-xl border p-2 transition-colors hover:bg-accent/50 has-focus-visible:ring-2 has-focus-visible:ring-ring',
                    selected && 'border-foreground ring-1 ring-foreground',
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
                    {selected && <Check className="ms-auto size-3.5 text-foreground" />}
                  </span>
                </label>
              )
            })}
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-2.5 font-medium text-foreground">Font</legend>
          <div className="flex flex-wrap gap-2">
            {fonts.map((f) => (
              <label
                key={f}
                className={cn(
                  `font-${f}`,
                  'flex h-11 cursor-pointer items-center gap-2 rounded-[9px] border px-3.5 text-[13px] text-foreground transition-colors hover:bg-accent/50 has-focus-visible:ring-2 has-focus-visible:ring-ring md:h-9',
                  font === f && 'border-foreground ring-1 ring-foreground',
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
                <span className="text-[15px] font-semibold">Aa</span>
                {fontLabel[f]}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </ContentSection>
  )
}
