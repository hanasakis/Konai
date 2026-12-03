
import base from './base.css?raw'
import github from './themes/github.css?raw'
import newsprint from './themes/newsprint.css?raw'
import night from './themes/night.css?raw'
import pixyll from './themes/pixyll.css?raw'
import whitey from './themes/whitey.css?raw'

export interface ThemeDef { id: string; name: string; mode: 'light' | 'dark'; css: string }

export const THEMES: ThemeDef[] = [
  { id: 'github', name: 'GitHub', mode: 'light', css: github },
  { id: 'newsprint', name: 'Newsprint', mode: 'light', css: newsprint },
  { id: 'night', name: 'Night', mode: 'dark', css: night },
  { id: 'pixyll', name: 'Pixyll', mode: 'light', css: pixyll },
  { id: 'whitey', name: 'Whitey', mode: 'light', css: whitey },
]

export const DEFAULT_CSS = base

export function themeById(id: string): ThemeDef {
  return THEMES.find((t) => t.id === id) || THEMES[0]
}

export function themeCss(id: string): string {
  return base + '\n' + themeById(id).css
}

export function isDarkTheme(id: string): boolean {
  return themeById(id).mode === 'dark'
}

let styleEl: HTMLStyleElement | null = null

let userStyleEl: HTMLStyleElement | null = null

// Read the rendered colors so user styles and the native caption stay in sync.
function syncCaptionColors() {
  const bar = document.querySelector('.konai-menubar')
  if (!window.konai?.app?.nativeCaption || !bar) return
  const style = getComputedStyle(bar)
  const pixel = document.createElement('canvas')
  pixel.width = pixel.height = 1
  const ctx = pixel.getContext('2d')
  if (!ctx) return
  const paint = (color: string) => {
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 1, 1)
    return '#' + Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), c => c.toString(16).padStart(2, '0')).join('')
  }
  const app = bar.closest('.konai-app')
  if (app) paint(getComputedStyle(app).backgroundColor)
  const bg = paint(style.backgroundColor)
  void window.konai.app.setCaptionColors(bg, paint(style.color))
}

export function applyUserCss(css: string): void {
  if (!css && !userStyleEl) return
  if (!userStyleEl) {
    userStyleEl = document.createElement('style')
    userStyleEl.id = 'konai-user-css'
    document.head.appendChild(userStyleEl)
  }
  userStyleEl.textContent = css
  syncCaptionColors()
}

export function applyTheme(id: string, dark: boolean): void {
  if (document.documentElement.dataset.konaiTheme !== id) applyUserCss('')
  document.documentElement.dataset.konaiTheme = id
  document.documentElement.dataset.konaiMode = dark ? 'dark' : 'light'
  if (!styleEl) {
    styleEl = document.createElement('style')
    styleEl.id = 'konai-theme'
    document.head.appendChild(styleEl)
  }
  styleEl.textContent = themeCss(id)
  syncCaptionColors()
}
