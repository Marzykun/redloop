import type { Input, Result } from './worker'

// Only this compile-time bundle becomes a worker script. Inputs cross the
// structured-clone boundary as data and are never interpreted as code.
declare const INSPECTION_BUNDLE: string

export function inspect(input: Input, receive: (result: Result) => void) {
  const url = URL.createObjectURL(new Blob([INSPECTION_BUNDLE], { type: 'text/javascript' }))
  let worker: Worker
  try {
    worker = new Worker(url)
  } finally {
    URL.revokeObjectURL(url)
  }
  const dispose = () => {
    clearTimeout(timer)
    worker.terminate()
  }
  const timer = setTimeout(() => {
    dispose()
    receive({ error: 'Inspection took too long. Try a smaller excerpt.' })
  }, 20000)
  worker.onmessage = (e: MessageEvent<Result>) => {
    dispose()
    receive(e.data)
  }
  worker.onerror = (e) => {
    e.preventDefault()
    dispose()
    receive({ error: 'Could not inspect this input locally.' })
  }
  worker.postMessage(input)
  return dispose
}
