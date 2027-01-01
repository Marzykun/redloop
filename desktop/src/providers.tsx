import { KeyRound, ShieldCheck, Trash2 } from 'lucide-preact'
import { Dialog } from './common'
import { displayRoute, type Route } from './catalog'
import { draw, modal, notify, post, priceKey, profile, running, settings, ui } from './store'

export function ProviderDialog({
  action,
  id,
  preset,
}: {
  action: 'add' | 'rotate' | 'remove'
  id?: string
  preset?: { name: string; base: string }
}) {
  const p = id ? profile(id) : null
  const remove = action === 'remove'
  const add = action === 'add'
  const title = add ? 'Add provider' : remove ? 'Remove ' + p?.name + '?' : 'Update API key'
  const close = () => {
    if (!ui.providerPending) modal(null)
  }
  return (
    <Dialog title={title} onClose={close} extra="provider-dialog">
      <form
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
          if (ui.providerPending || running() || ui.vaultError) return
          const values = new FormData(e.currentTarget)
          const text = (name: string) => String(values.get(name) || '').trim()
          const change = add
            ? {
                action,
                name: text('providerName'),
                base: text('base'),
                model: text('model'),
                key: text('token'),
              }
            : remove
              ? { action, id }
              : { action, id, key: text('token') }
          ui.providerError = ''
          ui.providerPending = true
          post('providerChange', { change })
          const input = e.currentTarget.querySelector<HTMLInputElement>('input[type=password]')
          if (input) input.value = ''
          draw()
        }}
      >
        {add ? (
          <>
            <p>
              Connect an OpenAI-compatible Chat Completions API. Only add a server you trust with your
              prompts and its own API key.
            </p>
            <label class="form-label">
              Provider name
              <input
                class="field"
                required
                name="providerName"
                defaultValue={preset?.name}
                data-first
                placeholder="MyProvider"
                maxLength={32}
                pattern="[a-zA-Z0-9_\-]+"
                title="Use letters, digits, dashes or underscores."
                spellcheck={false}
              />
              <span class="small muted">Use this name for @mentions. Leave out spaces.</span>
            </label>
            <label class="form-label">
              API base URL
              <input
                class="field mono"
                required
                name="base"
                defaultValue={preset?.base}
                readOnly={!!preset}
                type="url"
                placeholder="https://api.example.com/v1"
                maxLength={1024}
                spellcheck={false}
              />
            </label>
            <label class="form-label">
              Default model ID
              <input
                class="field mono"
                required
                name="model"
                placeholder="organization/model-name"
                maxLength={200}
                spellcheck={false}
              />
              <span class="small muted">
                Available immediately, even if the server has no model list.
              </span>
            </label>
          </>
        ) : (
          <div class="session-info">
            <strong>{p?.name}</strong>
            <code>{p?.base}</code>
          </div>
        )}
        {remove ? (
          <p>
            Remove its saved key, favorites and model settings from this device. Existing chats stay
            readable. Select a new model to start a separate conversation.
          </p>
        ) : (
          <>
            <label class="form-label">
              API key
              <input
                class="field mono"
                type="password"
                name="token"
                data-first={add ? undefined : true}
                autoComplete="new-password"
                maxLength={8192}
                placeholder={add ? 'Bearer token' : 'Enter a new key'}
                spellcheck={false}
              />
              <span class="small muted">
                Leave blank for a keyless local server. HTTP is limited to localhost and loopback
                addresses.
              </span>
            </label>
            <div class="credential-note">
              <ShieldCheck />
              <span>
                Windows protects the key for this account. Saving requests the model list from this API.
              </span>
            </div>
          </>
        )}
        {(ui.providerError || ui.vaultError || running()) && (
          <p class="error" role="alert">
            {ui.providerError || ui.vaultError || 'Wait for active requests to finish.'}
          </p>
        )}
        <div class="actions">
          <button
            class="btn"
            type="button"
            onClick={close}
            disabled={ui.providerPending}
            data-first={remove ? true : undefined}
          >
            Cancel
          </button>
          <button
            class={'btn ' + (remove ? 'danger' : 'primary')}
            type="submit"
            disabled={ui.providerPending || running() || !!ui.vaultError}
          >
            {remove ? <Trash2 /> : <KeyRound />}
            {ui.providerPending
              ? 'Saving…'
              : remove
                ? 'Remove provider'
                : add
                  ? 'Save provider'
                  : 'Update key'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

export function PricesDialog({ route }: { route: Route }) {
  const id = priceKey(route)
  const current = settings.prices[id]
  const close = () => modal(null)
  const save = () => {
    close()
    draw(true)
  }
  return (
    <Dialog title="Model rates" onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const form = new FormData(e.currentTarget)
          const input = Number(form.get('input'))
          const cached = Number(form.get('cached'))
          const output = Number(form.get('output'))
          if (![input, cached, output].every((n) => Number.isFinite(n) && n >= 0 && n <= 1000000))
            return notify('Use a valid price for each rate.')
          settings.prices[id] = { input, cached, output }
          save()
        }}
      >
        <div class="session-info">
          <strong>{displayRoute(route)}</strong>
          <span>USD per million tokens</span>
        </div>
        <p>
          Enter the rates from this provider. If there’s no cache discount, repeat the input rate. Redloop
          estimates token charges for replies with reported usage.
        </p>
        {(
          [
            ['input', 'Uncached input'],
            ['cached', 'Cached input'],
            ['output', 'Output'],
          ] as const
        ).map(([key, label]) => (
          <label class="form-label" key={key}>
            {label}
            <input
              class="field mono"
              type="number"
              min="0"
              max="1000000"
              step="any"
              name={key}
              data-first={key === 'input' ? true : undefined}
              required
              defaultValue={current?.[key]}
              placeholder="0.00"
            />
          </label>
        ))}
        <div class="actions wrap">
          {current && (
            <button
              type="button"
              class="quiet"
              onClick={() => {
                delete settings.prices[id]
                save()
              }}
            >
              Clear rates
            </button>
          )}
          <span class="spacer" />
          <button type="button" class="btn" onClick={close}>
            Cancel
          </button>
          <button type="submit" class="btn primary">
            Save rates
          </button>
        </div>
      </form>
    </Dialog>
  )
}
