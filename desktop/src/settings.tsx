import { ChevronRight, Plus, RefreshCcw, Trash2 } from 'lucide-preact'
import { ProviderSettings } from './models'
import {
  active,
  draw,
  editProvider,
  modal,
  post,
  running,
  settings,
  ui,
  openProject,
  project,
} from './store'
import { Options, Switch } from './common'

const shortcuts = [
  ['New session', 'Ctrl N'],
  ['New private session', 'Ctrl Shift N'],
  ['Search and commands', 'Ctrl K'],
  ['Switch session', 'Ctrl Tab'],
  ['Previous session', 'Ctrl Shift Tab'],
  ['Choose model', 'Ctrl M'],
  ['Session options and brief', 'F2'],
  ['Choose a subagent', '@'],
  ['Toggle sidebar', 'Ctrl B'],
  ['Settings', 'Ctrl ,'],
  ['New line', 'Shift Enter'],
]
export function Settings() {
  return (
    <div class="page-body">
      <div class="page-heading">
        <h1>Settings</h1>
        <span class="small muted mono">Redloop 0.5.0</span>
      </div>
      <div class="line-row section-top">
        <h2 class="grow">Model providers</h2>
        <button class="btn" onClick={() => editProvider('add')} disabled={!!ui.vaultError}>
          <Plus /> Add provider
        </button>
        <button class="btn" onClick={() => post('refresh')}>
          <RefreshCcw />
          Refresh keys
        </button>
      </div>
      <p class="intro">
        Expand a provider to load its models. Enabled models appear in Choose model and the @ menu. With
        Tools on, the session model can request enabled model IDs.
      </p>
      {ui.vaultError && (
        <p class="error" role="alert">
          {ui.vaultError}
        </p>
      )}
      <ProviderSettings />
      <button class="inline" onClick={() => modal({ kind: 'model', id: active().id })}>
        Choose provider and model <ChevronRight />
      </button>
      <h2 class="section-top">API costs</h2>
      <div class="line-row wrap">
        <button class="inline" onClick={() => openProject('Overview')}>
          Daily limits · {project().name} <ChevronRight />
        </button>
        <button class="inline" onClick={() => openProject('Models')}>
          Compare models and connect local servers <ChevronRight />
        </button>
      </div>
      <div class="settings-list">
        <div class="setting-row">
          <div class="grow">
            <strong>Economy mode</strong>
            <p>
              Up to 3 parent requests of 1,024 output tokens each and 1 subagent of 384 tokens per turn.
              New chats start with Tools off. Press F2 to override request limits.
            </p>
          </div>
          <Switch
            label="Economy mode"
            value={settings.economy}
            onChange={(v) => {
              settings.economy = v
              draw(true)
            }}
          />
        </div>
        <div class="setting-row">
          <div class="grow">
            <strong>Direct replies for @mentions</strong>
            <p>
              Send a standalone task to one model. Skip parent review and keep the exchange out of future
              prompts. You can switch back before sending.
            </p>
          </div>
          <Switch
            label="Direct replies for @mentions"
            value={settings.directReplies}
            onChange={(v) => {
              settings.directReplies = v
              draw(true)
            }}
          />
        </div>
      </div>
      <p class="intro cost-note">
        Set token rates with the $ button beside a model above. Estimates use reported tokens and exclude
        fees or credits. For plain chat, leave Tools and Research off to send fewer instructions.
      </p>
      <h2 class="section-top">Preferences</h2>
      <div class="settings-list">
        <div class="setting-row">
          <div class="grow">
            <strong>Appearance</strong>
            <p>Choose a theme for this device.</p>
          </div>
          <Options
            label="Appearance"
            value={settings.theme}
            options={[
              ['dark', 'Dark'],
              ['light', 'Light'],
              ['system', 'System'],
            ]}
            onChange={(v) => {
              settings.theme = v as typeof settings.theme
              draw(true)
            }}
          />
        </div>
        {(
          [
            ['motion', 'Smooth motion', 'Follow Windows reduced motion when enabled.'],
            [
              'stream',
              'Stream responses',
              'Turn off if a provider rejects streamed requests or omits usage.',
            ],
            [
              'privateDefault',
              'Start private sessions',
              'Keep new sessions and drafts out of saved history.',
            ],
          ] as const
        ).map(([key, label, desc]) => (
          <div class="setting-row" key={key}>
            <div class="grow">
              <strong>{label}</strong>
              <p>{desc}</p>
            </div>
            <Switch
              label={label}
              value={settings[key]}
              onChange={(v) => {
                settings[key] = v
                draw(true)
              }}
            />
          </div>
        ))}
      </div>
      <h2 class="section-top">Local history</h2>
      <p class="intro">
        Windows protects saved sessions, drafts and test history for your account in{' '}
        <code>%LOCALAPPDATA%\Redloop</code>. Private mode only changes local storage. Messages still go to
        your selected provider.
      </p>
      <button class="btn danger" disabled={running()} onClick={() => modal({ kind: 'clear' })}>
        <Trash2 />
        Clear history
      </button>
      <h2 class="section-top">Keyboard shortcuts</h2>
      <div class="shortcuts">
        {shortcuts.map(([desc, keys]) => (
          <div key={keys}>
            <span>{desc}</span>
            <kbd>{keys}</kbd>
          </div>
        ))}
      </div>
    </div>
  )
}
