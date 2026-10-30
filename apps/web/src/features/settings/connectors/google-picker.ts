/**
 * Google's file picker, limited to spreadsheets. Picking a file is what gives the app access to it (the drive.file
 * permission), so the owner chooses exactly which sheet we can open.
 */

type PickerData = { action: string; docs?: { id: string; name: string }[] }
type PickerBuilder = {
  addView: (view: unknown) => PickerBuilder
  setOAuthToken: (token: string) => PickerBuilder
  setDeveloperKey: (key: string) => PickerBuilder
  setAppId: (id: string) => PickerBuilder
  setTitle: (title: string) => PickerBuilder
  setCallback: (cb: (data: PickerData) => void) => PickerBuilder
  build: () => { setVisible: (on: boolean) => void }
}
declare global {
  interface Window {
    gapi?: { load: (lib: string, cb: () => void) => void }
    google?: {
      picker: {
        PickerBuilder: new () => PickerBuilder
        ViewId: { SPREADSHEETS: unknown }
        Action: { PICKED: string; CANCEL: string }
      }
    }
  }
}

let loading: Promise<void> | null = null

function loadPicker() {
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://apis.google.com/js/api.js'
    script.async = true
    script.onload = () => window.gapi?.load('picker', () => resolve())
    script.onerror = () => {
      loading = null
      reject(new Error('Google’s picker didn’t load. Check your connection and try again.'))
    }
    document.head.append(script)
  })
  return loading
}

/** Opens the picker; resolves with the chosen sheet, or null if the owner closed it. */
export async function pickSpreadsheet(config: { accessToken: string; apiKey: string; appId: string }) {
  await loadPicker()
  const picker = window.google?.picker
  if (!picker) throw new Error('Google’s picker didn’t load. Try again.')
  return new Promise<{ id: string; name: string } | null>((resolve) => {
    new picker.PickerBuilder()
      .addView(picker.ViewId.SPREADSHEETS)
      .setOAuthToken(config.accessToken)
      .setDeveloperKey(config.apiKey)
      .setAppId(config.appId)
      .setTitle('Choose your products sheet')
      .setCallback((data) => {
        if (data.action === picker.Action.PICKED) resolve(data.docs?.[0] ?? null)
        else if (data.action === picker.Action.CANCEL) resolve(null)
      })
      .build()
      .setVisible(true)
  })
}
