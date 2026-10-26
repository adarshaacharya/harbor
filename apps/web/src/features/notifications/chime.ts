let audio: AudioContext | undefined
let lastPlayed = 0

/** A short two-note chime, synthesised so there is no sound file to ship. Skips if one just played. */
export function playChime() {
  const now = Date.now()
  if (now - lastPlayed < 1500) return
  lastPlayed = now
  try {
    audio ??= new AudioContext()
    const start = audio.currentTime
    for (const [i, frequency] of [880, 1318.5].entries()) {
      const osc = audio.createOscillator()
      const gain = audio.createGain()
      const at = start + i * 0.12
      osc.type = 'sine'
      osc.frequency.value = frequency
      gain.gain.setValueAtTime(0, at)
      gain.gain.linearRampToValueAtTime(0.18, at + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.45)
      osc.connect(gain).connect(audio.destination)
      osc.start(at)
      osc.stop(at + 0.5)
    }
  } catch {
    // Browsers block audio until the page has been interacted with; the visual alerts still work.
  }
}
