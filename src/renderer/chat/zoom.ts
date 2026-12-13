const key = 'chat-font-size'
const defaultSize = 16

function savedSize(): number {
  try {
    const saved = Number(localStorage.getItem(key))
    if (Number.isInteger(saved) && saved >= 14 && saved <= 31) return saved
    // In 0.5 both views used this setting. Keep its reading size in Chat only.
    const shared = Number(localStorage.getItem('terminal-font-size'))
    if (Number.isInteger(shared) && shared >= 9 && shared <= 28) return Math.max(14,shared+3)
  } catch { /* Storage may be unavailable. */ }
  return defaultSize
}

let size = savedSize()
const apply = () => document.documentElement.style.setProperty('--chat-size',size+'px')
apply()

export function zoomChat(step: -1 | 0 | 1): void {
  size = step === 0 ? defaultSize : Math.min(31,Math.max(14,size+step))
  apply()
  try { localStorage.setItem(key,String(size)) } catch { /* Adjust this window only. */ }
}
