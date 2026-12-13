// @vitest-environment happy-dom
/// <reference lib="dom" />
import { afterEach, expect, it, vi } from 'vitest'

const size=()=>document.documentElement.style.getPropertyValue('--chat-size')
afterEach(()=>{
  vi.unstubAllGlobals()
  vi.resetModules()
  localStorage.clear()
})

it('migrates the shared size into Chat only, clamps zoom and remembers a reset',async()=>{
  localStorage.setItem('terminal-font-size','21')
  const {zoomChat}=await import('../src/renderer/chat/zoom')
  expect(size()).toBe('24px')
  for(let n=0;n<14;n++) zoomChat(1)
  expect(size()).toBe('31px')
  for(let n=0;n<30;n++) zoomChat(-1)
  expect(size()).toBe('14px')
  zoomChat(0)
  expect(localStorage.getItem('terminal-font-size')).toBe('21')
  expect(localStorage.getItem('terminal-text-size')).toBeNull()
  vi.resetModules()
  await import('../src/renderer/chat/zoom')
  expect(size()).toBe('16px')
})
it('supports read-only windows and invalid preferences',async()=>{
  localStorage.setItem('chat-font-size','300')
  await import('../src/renderer/chat/zoom')
  expect(size()).toBe('16px')
  vi.resetModules()
  vi.stubGlobal('localStorage',null)
  const {zoomChat}=await import('../src/renderer/chat/zoom')
  zoomChat(1)
  expect(size()).toBe('17px')
})
