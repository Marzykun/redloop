import { useEffect, useState } from 'preact/hooks'
import {
  Check,
  ChevronDown,
  CloudOff,
  DollarSign,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Star,
} from 'lucide-preact'
import {
  available,
  displayRoute,
  enabled,
  errors,
  favorite,
  isFavorite,
  loading,
  loadModels,
  matches,
  models,
  same,
  setVisible,
  type Model,
  type Route,
} from './catalog'
import {
  chooseModel,
  permitted,
  editProvider,
  priceKey,
  modal,
  notify,
  profile,
  settings,
  show,
  ui,
  bytes,
  type Profile,
  type Session,
} from './store'
import { Dialog, IconButton, Switch } from './common'

function StarButton({ route }: { route: Route }) {
  const on = isFavorite(route)
  const text = (on ? 'Unfavorite ' : 'Favorite ') + displayRoute(route)
  return (
    <button
      type="button"
      title={text}
      aria-label={text}
      aria-pressed={on}
      class={'icon-btn star-btn' + (on ? ' starred' : '')}
      onClick={() => favorite(route)}
    >
      <Star fill={on ? 'currentColor' : 'none'} />
    </button>
  )
}

function Detail({ model }: { model: Model }) {
  const parts = [
    model.context ? Math.round(model.context / 1024) + 'k context' : '',
    model.tools === true ? 'Tools' : model.tools === false ? 'Text only' : '',
    model.implicitCache ? 'Auto cache' : '',
  ].filter(Boolean)
  return parts.length ? <small>{parts.join(' · ')}</small> : null
}
function ModelRow({
  p,
  model,
  session,
  visible = true,
}: {
  p: Profile
  model: Model
  session?: Session
  visible?: boolean
}) {
  const r = { provider: p.id, model: model.id }
  const current = session && same(session, r)
  const text = displayRoute(r)
  const content = (
    <div class="model-label">
      <strong>{model.id}</strong>
      <Detail model={model} />
    </div>
  )
  return (
    <div class={'model-row' + (current ? ' current-model' : '') + (visible ? '' : ' disabled-model')}>
      {session ? (
        <button
          class="model-action"
          type="button"
          title={model.name || text}
          disabled={!p.configured}
          aria-label={'Use ' + text}
          onClick={() => chooseModel(session, p.id, model.id)}
        >
          {content}
          {current && <Check />}
        </button>
      ) : (
        content
      )}
      {!session && (
        <IconButton
          label={'Set rates for ' + text}
          active={!!settings.prices[priceKey(r)]}
          onClick={() => modal({ kind: 'prices', route: r })}
        >
          <DollarSign />
        </IconButton>
      )}
      <StarButton route={r} />
      {!session && (
        <Switch
          label={'Enable ' + text}
          value={visible}
          onChange={(on) => setVisible(p.id, [model.id], on)}
        />
      )}
    </div>
  )
}
function CustomModel({ id }: { id: string }) {
  const [value, setValue] = useState('')
  return (
    <form
      class="custom-model line-row"
      onSubmit={(e) => {
        e.preventDefault()
        const model = value.trim()
        if (!model || bytes(model) > 200 || /[\s\x00-\x1f\x7f]/.test(model))
          return notify('Enter a model ID up to 200 bytes without spaces.')
        if (!models(id).some((m) => m.id === model))
          settings.custom[id] = [...(settings.custom[id] || []), model]
        setVisible(id, [model], true)
        setValue('')
        notify('Model enabled.')
      }}
    >
      <input
        aria-label="Custom model ID"
        placeholder="Add an unlisted model ID"
        value={value}
        class="field grow mono"
        spellcheck={false}
        onInput={(e) => setValue(e.currentTarget.value)}
      />
      <button type="submit" class="btn" disabled={!value.trim()}>
        <Plus />
        Add
      </button>
    </form>
  )
}
function ProviderList({ session }: { session?: Session }) {
  const [open, setOpen] = useState('')
  const [query, setQuery] = useState('')
  const [modelQuery, setModelQuery] = useState('')
  const [mode, setMode] = useState('All')
  const filtered = query.trim()
  const favoriteRows = settings.favorites.filter((r) => available(r) && matches(r, filtered))
  useEffect(() => {
    if (open) loadModels(open)
  }, [open])
  function expand(id: string) {
    setOpen(id === open ? '' : id)
    setModelQuery('')
    setMode('All')
  }
  return (
    <>
      {session && (
        <>
          <label class="field-icon">
            <Search />
            <input
              data-first
              type="search"
              autoComplete="off"
              placeholder="Find a provider or model…"
              aria-label="Search models"
              value={query}
              onInput={(e) => {
                setQuery(e.currentTarget.value)
                if (e.currentTarget.value.trim()) for (const p of ui.profiles) loadModels(p.id)
              }}
            />
          </label>
          {!!favoriteRows.length && (
            <div class="favorites">
              <h3>Favorites</h3>
              {favoriteRows.map((r) => (
                <div key={displayRoute(r)} class="favorite-row">
                  <button
                    type="button"
                    class="favorite-pick"
                    onClick={() => chooseModel(session, r.provider, r.model)}
                  >
                    <span class="clip">{r.model}</span>
                    <span>({profile(r.provider).name})</span>
                  </button>
                  <StarButton route={r} />
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {session && <h3>Providers</h3>}
      <div class={'provider-list' + (session ? '' : ' catalog-settings')}>
        {ui.profiles
          .filter((p) => permitted(p.id))
          .map((p) => {
            const all = models(p.id)
            const visible = enabled(p.id)
            const allowed = new Set(visible.map((m) => m.id))
            const busy = loading.has(p.id)
            const err = errors.get(p.id)
            const search = session ? filtered : modelQuery.trim()
            const rows = (session ? visible : all).filter(
              (m) =>
                matches({ provider: p.id, model: m.id }, search, m) &&
                (mode === 'All' || (mode === 'Enabled' ? allowed.has(m.id) : !allowed.has(m.id))),
            )
            const auto = !!session && !!filtered
            const expanded = auto ? rows.length > 0 : open === p.id
            if (auto && !rows.length && !busy) return null
            const catalog = settings.catalogs[p.id]
            return (
              <section class={'provider-block' + (expanded ? ' expanded' : '')} key={p.id}>
                <button
                  type="button"
                  class="provider-head"
                  aria-expanded={expanded}
                  aria-label={p.name}
                  onClick={() => {
                    if (auto) {
                      setQuery('')
                      setOpen(p.id)
                    } else expand(p.id)
                  }}
                >
                  <i class={'dot' + (p.configured ? ' ok' : '')} />
                  <strong>{p.name}</strong>
                  <span class="spacer" />
                  {!session && (
                    <small>
                      {!p.configured
                        ? 'No key'
                        : catalog
                          ? visible.length + ' / ' + all.length + ' enabled'
                          : p.keyless
                            ? 'Local · No key'
                            : p.custom
                              ? 'Key saved'
                              : 'Key detected'}
                    </small>
                  )}
                  {busy ? <span class="spinner" /> : <ChevronDown />}
                </button>
                {expanded && (
                  <div class="catalog-body">
                    {!session && (
                      <div class="catalog-info">
                        <span class="mono clip">{p.base}</span>
                        {p.custom ? (
                          <span>{p.keyless ? 'Local · No key' : 'Windows protected'}</span>
                        ) : (
                          <span class="mono">{p.id.toUpperCase()}_API_KEY</span>
                        )}
                      </div>
                    )}
                    {!session && p.custom && (
                      <div class="line-row provider-actions">
                        <button
                          class="inline"
                          disabled={busy}
                          onClick={() => editProvider('rotate', p.id)}
                        >
                          Update API key
                        </button>
                        <span class="spacer" />
                        <button
                          class="inline danger"
                          disabled={busy}
                          onClick={() => editProvider('remove', p.id)}
                        >
                          Remove provider
                        </button>
                      </div>
                    )}
                    {!p.configured && (
                      <p class="small muted">
                        Set {p.id.toUpperCase()}_API_KEY in your Windows user variables, then refresh
                        keys.
                      </p>
                    )}
                    {err && (
                      <p class="catalog-error">
                        <CloudOff />
                        {err}{' '}
                        {catalog ? 'Showing the last saved list.' : 'Showing locally configured models.'}
                      </p>
                    )}
                    {!auto && (
                      <div class="catalog-actions">
                        {!session ? (
                          <label class="field-icon grow">
                            <Search />
                            <input
                              type="search"
                              placeholder="Filter model IDs…"
                              aria-label={'Filter ' + p.name + ' models'}
                              value={modelQuery}
                              onInput={(e) => setModelQuery(e.currentTarget.value)}
                            />
                          </label>
                        ) : (
                          <small class="grow">
                            {busy ? 'Loading catalog…' : visible.length + ' enabled'}
                          </small>
                        )}
                        <IconButton
                          label={'Refresh ' + p.name + ' models'}
                          onClick={() => loadModels(p.id, true)}
                          disabled={busy || !p.configured}
                        >
                          <RefreshCw />
                        </IconButton>
                      </div>
                    )}
                    {!session && (
                      <div class="model-bulk">
                        <div class="segmented">
                          {['All', 'Enabled', 'Hidden'].map((name) => (
                            <button
                              type="button"
                              key={name}
                              class={mode === name ? 'on' : ''}
                              onClick={() => setMode(name)}
                            >
                              {name}
                            </button>
                          ))}
                        </div>
                        <span class="spacer" />
                        <button
                          class="inline"
                          disabled={!rows.length}
                          onClick={() =>
                            setVisible(
                              p.id,
                              rows.map((r) => r.id),
                              true,
                            )
                          }
                        >
                          Enable {search || mode !== 'All' ? 'shown' : 'all'}
                        </button>
                        <button
                          class="inline muted"
                          disabled={!rows.length}
                          onClick={() =>
                            setVisible(
                              p.id,
                              rows.map((r) => r.id),
                              false,
                            )
                          }
                        >
                          Hide {search || mode !== 'All' ? 'shown' : 'all'}
                        </button>
                      </div>
                    )}
                    <div class="catalog-models" key={search + mode}>
                      {rows.map((m) => (
                        <ModelRow
                          key={m.id}
                          p={p}
                          model={m}
                          session={session}
                          visible={allowed.has(m.id)}
                        />
                      ))}
                      {!rows.length && !busy && (
                        <p class="small muted">
                          {session
                            ? 'All models are hidden. Enable one in Settings.'
                            : 'No models match the filter.'}
                        </p>
                      )}
                    </div>
                    {!session && <CustomModel id={p.id} />}
                  </div>
                )}
              </section>
            )
          })}
        {filtered &&
          !ui.profiles.some(
            (p) =>
              loading.has(p.id) ||
              enabled(p.id).some((m) => matches({ provider: p.id, model: m.id }, filtered, m)),
          ) && (
            <p class="small muted empty-models">
              No enabled models match. Check Settings to see hidden models.
            </p>
          )}
      </div>
    </>
  )
}
export function ProviderSettings() {
  return <ProviderList />
}
export function ModelSelect({ s }: { s: Session }) {
  return (
    <Dialog title="Choose model" onClose={() => modal(null)} extra="models-dialog">
      <ProviderList session={s} />
      <div class="model-footer">
        <span class="small muted">
          {s.turns.length
            ? 'Changing models opens a new session.'
            : s.brief
              ? 'A new provider opens a fresh session.'
              : 'Choose a provider to see its models.'}
        </span>
        <button class="quiet" onClick={() => show('settings')}>
          <Settings2 />
          Manage models
        </button>
      </div>
    </Dialog>
  )
}
