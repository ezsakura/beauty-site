import { useEffect, useState } from 'react'
import { Check, Info, X } from 'lucide-react'

export type NotificationKind = 'success' | 'error' | 'info'
type NotificationItem = { id: number; message: string; kind: NotificationKind }
const eventName = 'buildcorp:notification'
let nextId = 0

export function notify(message: string, kind: NotificationKind = 'success') {
  if (!message || typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(eventName, { detail: { id: ++nextId, message, kind } }))
}

export function NotificationViewport() {
  const [items, setItems] = useState<NotificationItem[]>([])

  useEffect(() => {
    const timers = new Map<number, number>()
    function onNotification(event: Event) {
      const item = (event as CustomEvent<NotificationItem>).detail
      setItems((current) => [...current.slice(-2), item])
      timers.set(item.id, window.setTimeout(() => {
        setItems((current) => current.filter((entry) => entry.id !== item.id))
        timers.delete(item.id)
      }, item.kind === 'error' ? 6500 : 4200))
    }
    window.addEventListener(eventName, onNotification)
    return () => {
      window.removeEventListener(eventName, onNotification)
      timers.forEach(window.clearTimeout)
    }
  }, [])

  return <div className="toast-stack" aria-live="polite" aria-relevant="additions text">
    {items.map((item) => <div className={`toast toast-${item.kind}`} key={item.id} role={item.kind === 'error' ? 'alert' : 'status'}>
      <span className="toast-mark" aria-hidden="true">{item.kind === 'success' ? <Check size={15} /> : <Info size={15} />}</span>
      <span className="toast-message">{item.message}</span>
      <button type="button" className="toast-close" aria-label="Закрыть уведомление" onClick={() => setItems((current) => current.filter((entry) => entry.id !== item.id))}><X size={15} /></button>
    </div>)}
  </div>
}
