import { Blocks, Check, Copy, Eye, Globe, Monitor, ShieldCheck } from 'lucide-preact'
import { IconButton, Switch } from './common'
import { copy, draw, post, ui } from './store'

export function Extensions() {
  const { enabled, origin, connected, directory, error, researchBrowser } = ui.browser
  const state = connected ? 'Connected' : enabled ? 'Waiting for a tab' : 'Off'
  return (
    <div class="page-body extensions">
      <div class="page-heading">
        <h1>Extensions</h1>
        <span class="local">
          <ShieldCheck />
          Per-tab access
        </span>
      </div>
      <p class="intro">
        Connect a browser tab for research. Review each excerpt before sharing it with a model.
      </p>
      <section class="browser-card">
        <div class="line-row">
          <span class="ext-logo">
            <Globe />
          </span>
          <div class="grow">
            <h2>Redloop for Chrome &amp; Edge</h2>
            <div class="line-row small muted">
              <i class={'dot' + (connected ? ' ok' : '')} />
              {state}
              {connected && (
                <span class="clip mono" title={origin}>
                  {origin}
                </span>
              )}
            </div>
          </div>
          <Switch
            label="Enable browser connection"
            value={enabled}
            disabled={ui.linking}
            onChange={(enable) => {
              ui.linking = true
              draw()
              post('tabLink', { enable })
            }}
          />
        </div>
        {researchBrowser && (
          <div class="tab-controls">
            <button class="btn" disabled={!enabled} onClick={() => post('openResearchBrowser')}>
              <Globe /> Open Redloop Browser
            </button>
            <span class="muted small">Separate profile · Tab Link included</span>
          </div>
        )}
        {error && (
          <p class="error" role="alert">
            {error}
          </p>
        )}
        {connected && (
          <div class="tab-controls">
            <button
              class="btn"
              disabled={ui.previewing}
              onClick={() => {
                ui.previewing = true
                draw()
                post('tabPreview')
              }}
            >
              <Eye />
              {ui.previewing ? 'Reading…' : 'Preview locally'}
            </button>
            {ui.preview && (
              <button
                class="quiet"
                onClick={() => {
                  ui.preview = ''
                  draw()
                }}
              >
                Clear preview
              </button>
            )}
          </div>
        )}
        {ui.preview && (
          <pre class="tab-preview" dir="auto">
            {ui.preview}
          </pre>
        )}
      </section>
      <h2 class="line-row section-top">
        <Blocks />
        Connect a tab
      </h2>
      <ol class="steps">
        <li>
          <span>{enabled ? <Check /> : '1'}</span>
          <div>
            <strong>Enable the browser connection</strong>
            <p>
              Use the switch above to register the local helper for this Windows account. Turning it off
              removes the registration.
            </p>
          </div>
        </li>
        <li>
          <span>{connected ? <Check /> : '2'}</span>
          <div>
            <strong>
              {researchBrowser ? 'Optional setup for Edge or Chrome' : 'Load the extension once'}
            </strong>
            <p>
              Visit <code>chrome://extensions</code> or <code>edge://extensions</code>. Turn on Developer
              mode, choose <b>Load unpacked</b> and select this folder.
            </p>
            <div class="path-row">
              <Monitor />
              <code class="grow clip" title={directory || ''}>
                {directory || 'extension'}
              </code>
              <IconButton
                label="Copy extension folder"
                disabled={!directory}
                onClick={() => copy(directory || '')}
              >
                <Copy />
              </IconButton>
            </div>
          </div>
        </li>
        <li>
          <span>{connected ? <Check /> : '3'}</span>
          <div>
            <strong>Click Redloop on the page you want to read</strong>
            <p>
              Keep Redloop open. Use the extension menu or <kbd>Alt+Shift+L</kbd> if assigned. Click again
              or leave the page to disconnect.
            </p>
          </div>
        </li>
      </ol>
      <section class="ext-details">
        <h2>What the model can request</h2>
        <p>
          With Tools enabled, ask for headings, a text excerpt or a phrase from the linked page. Redloop
          skips forms and editable fields. Check previews for sensitive text.
        </p>
        <p>
          The extension has no commands to click, navigate, enter data or read cookies. Page content can
          still contain misleading instructions.
        </p>
      </section>
    </div>
  )
}
