// Track the window separately: switching applications can leave the tab visible.
// All consumers share the same snapshot, including editors mounted mid-request.
const listeners = new Set<(concealed: boolean) => void>()
let blurred = false
let suspended = false

export function isBackgrounded() {
  return blurred || suspended || document.visibilityState === 'hidden'
}

function update(event: Event) {
  // Moving focus from the document to an input is not a window switch.
  if (event.type === 'blur' && event instanceof FocusEvent && event.relatedTarget instanceof Node) return
  if (event.type === 'blur') blurred = true
  if (event.type === 'focus') blurred = false
  if (event.type === 'pagehide') suspended = true
  if (event.type === 'pageshow') suspended = false
  if ((event.type === 'visibilitychange' || event.type === 'pageshow') && document.hasFocus()) blurred = false
  const concealed = isBackgrounded()
  for (const notify of listeners) notify(concealed)
}

const windowEvents = ['blur', 'focus', 'pagehide', 'pageshow']

export function observeVisibility(notify: (concealed: boolean) => void) {
  if (!listeners.size) {
    for (const event of windowEvents) window.addEventListener(event, update)
    document.addEventListener('visibilitychange', update)
  }
  listeners.add(notify)
  notify(isBackgrounded())
  return () => {
    listeners.delete(notify)
    if (listeners.size) return
    for (const event of windowEvents) window.removeEventListener(event, update)
    document.removeEventListener('visibilitychange', update)
    blurred = suspended = false
  }
}
