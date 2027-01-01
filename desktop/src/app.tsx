import { render } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'
import { CircleAlert } from 'lucide-preact'
import {
  active,
  boot,
  db,
  draw,
  focusDraft,
  modal,
  newSession,
  post,
  selectTab,
  settings,
  show,
  sortedTabs,
  ui,
  type ToolId,
} from './store'
import { Borders, collapse, cycleTab, ModalLayer, Sidebar, Titlebar } from './navigation'
import { Chat } from './chat'
import { Cache } from './cache'
import { Research, Tool, ToolDirectory } from './tools'
import { FindingReview } from './finding-review'
import { Settings } from './settings'
import { inspect } from './run-inspection'
import './app.css'
import './models.css'
import './agents.css'
import { Extensions } from './extensions'
import { Projects } from './projects'
import './projects.css'

const light = matchMedia('(prefers-color-scheme: light)')
light.addEventListener('change', () => draw())
function shortcuts(e: KeyboardEvent) {
  if (!ui.ready || ui.closing || e.altKey || e.isComposing) return
  if (ui.modal) {
    if (e.ctrlKey && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      modal(ui.modal.kind === 'palette' ? null : { kind: 'palette' })
    }
    return
  }
  const key = e.key.toLowerCase()
  if (e.ctrlKey) {
    if (key === 'n') newSession(settings.provider, e.shiftKey || settings.privateDefault)
    else if (key === 'k' || key === 'p') modal({ kind: 'palette' })
    else if (key === 'b') collapse()
    else if (key === 'tab') cycleTab(e.shiftKey ? -1 : 1)
    else if (key === 'm') modal({ kind: 'model', id: active().id })
    else if (key === ',') show('settings')
    else if (/^[1-9]$/.test(key)) {
      const tab = sortedTabs()[Number(key) - 1]
      if (tab) selectTab(tab.id)
    } else return
  } else if (key === 'f2') modal({ kind: 'rename', id: active().id })
  else if (key === 'escape' && ui.page !== 'chat') {
    if (ui.tool) show('tools')
    else show('chat')
  } else return
  e.preventDefault()
}
window.addEventListener('keydown', shortcuts)
window.addEventListener('dragover', (e) => e.preventDefault())
window.addEventListener('drop', (e) => e.preventDefault())
function LocalTools() {
  const visited = useRef(new Set<ToolId>())
  if (ui.tool) visited.current.add(ui.tool)
  return (
    <>
      {Array.from(visited.current).map((id) => (
        <div key={id} class="scroll-page" hidden={ui.page !== 'tools' || ui.tool !== id}>
          {id === 'decepticon' ? <FindingReview /> : <Tool id={id} />}
        </div>
      ))}
    </>
  )
}
function App() {
  const dark = settings.theme === 'dark' || (settings.theme === 'system' && !light.matches)
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.documentElement.classList.toggle('static', !settings.motion)
  }, [dark, settings.motion])
  useLayoutEffect(() => {
    if (document.querySelector('#draft') && document.querySelector('[role=tab]')) {
      if (ui.check) {
        return inspect(
          {
            id: 'hash',
            file: new File(['abc'], 'test'),
            value: '',
            toggle: false,
            algorithm: 'SHA-256',
            secondary: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
          },
          (result) => {
            const ok =
              'report' in result && result.report.summary === 'Digest matches' && ui.profiles.length === 5
            post(ok ? 'ready' : 'testError')
          },
        )
      }
      post('ready')
      focusDraft()
    }
  }, [])
  return (
    <div class="shell" inert={ui.closing}>
      <Sidebar />
      <main>
        <Titlebar />
        {ui.storageError && (
          <div class="alert" role="alert">
            <CircleAlert />
            {ui.storageError}
          </div>
        )}
        {ui.page === 'chat' && <Chat key={active().id} />}
        {ui.page !== 'chat' && !ui.tool && (
          <div class="scroll-page" key={ui.page}>
            {ui.page === 'projects' ? (
              <Projects key={db.current} />
            ) : ui.page === 'cache' ? (
              <Cache />
            ) : ui.page === 'extensions' ? (
              <Extensions />
            ) : ui.page === 'settings' ? (
              <Settings />
            ) : ui.page === 'research' ? (
              <Research />
            ) : (
              <ToolDirectory />
            )}
          </div>
        )}
        <LocalTools key={ui.scratchKey} />
      </main>
      <Borders />
      <ModalLayer key={ui.modal?.kind} />
      {ui.notice && (
        <div role="status" class="toast">
          {ui.notice}
        </div>
      )}
    </div>
  )
}
const root = document.getElementById('app')!
boot(() => render(<App />, root))
