
import React, { useEffect, useInsertionEffect, useLayoutEffect, useRef, useState } from 'react'

export interface MenuNode {
  kind: 'item' | 'sep' | 'submenu'
  id?: string
  label?: string
  icon?: string
  shortcut?: string
  danger?: boolean
  disabled?: boolean
  children?: MenuNode[]
}

export interface ContextMenuProps {
  x: number
  y: number
  nodes: MenuNode[]
  title?: string
  onCommand: (id: string) => void
  onClose: () => void
}

const STYLE_ID = 'konai-context-menu-style'
const EDGE = 8
const fit = (offset: number, size: number, limit: number) => Math.max(EDGE, Math.min(offset, limit - size - EDGE))

const CSS = [
  '.konai-ctx { position: fixed; z-index: 3000; min-width: 230px; padding: 6px; border-radius: 10px;',
  '  background: var(--konai-menu-bg, var(--konai-bg)); color: var(--konai-text);',
  '  border: 1px solid var(--konai-border); box-shadow: 0 12px 32px var(--konai-shadow);',
  '  font-family: var(--chrome-font, "Segoe UI", sans-serif); font-size: 13px; user-select: none; }',
  '.konai-ctx-title { padding: 6px 10px 8px; color: var(--konai-text-muted); font-size: 11.5px; border-bottom: 1px solid var(--konai-border); margin-bottom: 5px; }',
  '.konai-ctx-row { display: flex; align-items: center; gap: 9px; padding: 6px 10px; border-radius: 6px; cursor: default; white-space: nowrap; }',
  '.konai-ctx-row:hover, .konai-ctx-row.focus { background: var(--konai-menu-hover, var(--konai-side-hover)); }',
  '.konai-ctx-row.disabled { opacity: .45; pointer-events: none; }',
  '.konai-ctx-row.danger { color: #cf222e; }',
  '.konai-ctx-icon { width: 16px; height: 16px; flex: none; display: inline-flex; align-items: center; justify-content: center; color: var(--konai-text-muted); }',
  '.konai-ctx-row.danger .konai-ctx-icon { color: #cf222e; }',
  '.konai-ctx-label { flex: 1; }',
  '.konai-ctx-short { color: var(--konai-text-muted); font-size: 11px; }',
  '.konai-ctx-caret { color: var(--konai-text-muted); font-size: 10px; }',
  '.konai-ctx-sep { height: 1px; background: var(--konai-border); margin: 5px 8px; }',
  '.konai-ctx-sub { position: fixed; z-index: 3001; min-width: 210px; padding: 6px; border-radius: 10px;',
  '  background: var(--konai-menu-bg, var(--konai-bg)); color: var(--konai-text); border: 1px solid var(--konai-border);',
  '  box-shadow: 0 12px 32px var(--konai-shadow); font-family: var(--chrome-font, "Segoe UI", sans-serif); font-size: 13px; }',
  '.konai-ctx-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 2px; padding: 4px; }',
  '.konai-ctx-grid button { border: 1px solid transparent; background: transparent; color: var(--konai-text); border-radius: 7px; padding: 7px 4px; cursor: default; display: flex; flex-direction: column; align-items: center; gap: 3px; font-size: 11px; }',
  '.konai-ctx-grid button:hover { background: var(--konai-menu-hover, var(--konai-side-hover)); }',
  '.konai-ctx-grid button span { font-size: 10.5px; color: var(--konai-text-muted); }',
  '.konai-ctx, .konai-ctx-sub { box-sizing: border-box; max-height: calc(100vh - 16px); overflow-y: auto; overscroll-behavior: contain; }',
].join('\n')

function Icon({ name }: { name: string }) {
  const common = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  switch (name) {
    case 'bold': return <svg {...common}><path d="M4 2h4.5a3 3 0 0 1 0 6H4z" /><path d="M4 8h5a3 3 0 0 1 0 6H4z" /></svg>
    case 'italic': return <svg {...common}><path d="M10 2H7M9 14H6M10 2 6 14" /></svg>
    case 'code': return <svg {...common}><path d="M6 4 3 8l3 4M10 4l3 4-3 4" /></svg>
    case 'link': return <svg {...common}><path d="M6.5 9.5a3 3 0 0 0 4.2 0l1.6-1.6a3 3 0 0 0-4.2-4.2l-.8.8" /><path d="M9.5 6.5a3 3 0 0 0-4.2 0l-1.6 1.6a3 3 0 0 0 4.2 4.2l.8-.8" /></svg>
    case 'clear': return <svg {...common}><path d="M3 13 9 3l4 4-6 6H3z" /></svg>
    case 'quote': return <svg {...common}><path d="M3 4h10v8H8l-3 3v-3H3z" /></svg>
    case 'ul': return <svg {...common}><path d="M6 4h7M6 8h7M6 12h7" /><circle cx="3.2" cy="4" r="1" fill="currentColor" stroke="none" /><circle cx="3.2" cy="8" r="1" fill="currentColor" stroke="none" /><circle cx="3.2" cy="12" r="1" fill="currentColor" stroke="none" /></svg>
    case 'ol': return <svg {...common}><path d="M6 4h7M6 8h7M6 12h7" /><text x="1.5" y="5.4" fontSize="5" fill="currentColor" stroke="none">1</text><text x="1.5" y="9.4" fontSize="5" fill="currentColor" stroke="none">2</text><text x="1.5" y="13.4" fontSize="5" fill="currentColor" stroke="none">3</text></svg>
    case 'task': return <svg {...common}><rect x="2.5" y="2.5" width="11" height="11" rx="2.5" /><path d="M5 8.2 7 10l4-4" /></svg>
    case 'heading': return <svg {...common}><path d="M4 3v10M12 3v10M4 8h8" /><path d="M3 13h10" /></svg>
    case 'table': return <svg {...common}><rect x="2.5" y="3.5" width="11" height="9" rx="1.5" /><path d="M2.5 6.7h11M2.5 9.8h11M8 3.5v9" /></svg>
    case 'math': return <svg {...common}><path d="M3 13c3-1 3-9 5-10M13 3c-1 3-3 7-5 10M4 9h8" /></svg>
    case 'mermaid': return <svg {...common}><path d="M2.5 4h11l-2.5 6h-6z" /><path d="M8 10v2M5 12h6" /></svg>
    case 'image': return <svg {...common}><rect x="2.5" y="3.5" width="11" height="9" rx="1.5" /><circle cx="5.6" cy="6.6" r="1.1" /><path d="M3.5 11.5 7 8l2.5 2.5L11.5 9l1 1.5" /></svg>
    case 'footnote': return <svg {...common}><path d="M3 13V6l5 4 5-4v7" /><path d="M3 4h4" /></svg>
    case 'toc': return <svg {...common}><path d="M3 4h10M3 8h10M3 12h7" /></svg>
    case 'copy': return <svg {...common}><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 3.5h-7a1 1 0 0 0-1 1v7" /></svg>
    case 'cut': return <svg {...common}><circle cx="4" cy="4" r="1.6" /><circle cx="4" cy="12" r="1.6" /><path d="M5.4 5.2 12 12M5.4 10.8 12 4" /></svg>
    case 'paste': return <svg {...common}><rect x="4" y="3.5" width="8" height="10" rx="1.5" /><path d="M6.5 3.5V2.8A.8.8 0 0 1 7.3 2h1.4a.8.8 0 0 1 .8.8v.7" /></svg>
    case 'trash': return <svg {...common}><path d="M3.5 4.5h9M6 4.5V3.2A.7.7 0 0 1 6.7 2.5h2.6a.7.7 0 0 1 .7.7v1.3M5 4.5 5.6 13a.8.8 0 0 0 .8.8h3.2a.8.8 0 0 0 .8-.8L11 4.5" /></svg>
    case 'search': return <svg {...common}><circle cx="7" cy="7" r="4" /><path d="M10 10l3 3" /></svg>
    case 'select': return <svg {...common}><path d="M4 3h8v10H4z" /><path d="M5.5 5.5h5M5.5 8h5M5.5 10.5h3" /></svg>
    default: return <svg {...common}><circle cx="8" cy="8" r="5" /></svg>
  }
}

export function ContextMenu(props: ContextMenuProps) {
  const ref = useRef<HTMLDivElement | null>(null)
  const subRef = useRef<HTMLDivElement | null>(null)
  const [openSub, setOpenSub] = useState<{ node: MenuNode; row: HTMLDivElement } | null>(null)
  const [focusIdx, setFocusIdx] = useState(-1)

  useInsertionEffect(() => {
    if (!document.getElementById(STYLE_ID)) {
      const s = document.createElement('style')
      s.id = STYLE_ID
      s.textContent = CSS
      document.head.appendChild(s)
    }
  }, [])

  useLayoutEffect(() => {
    const menu = ref.current
    if (!menu) return
    const sub = subRef.current
    const place = () => {
      const { innerWidth: w, innerHeight: h } = window
      const size = menu.getBoundingClientRect()
      menu.style.left = fit(props.x, size.width, w) + 'px'
      menu.style.top = fit(props.y, size.height, h) + 'px'
      if (!openSub || !sub) return
      const parent = menu.getBoundingClientRect()
      const row = openSub.row.getBoundingClientRect()
      if (row.bottom <= parent.top || row.top >= parent.bottom) { setOpenSub(null); return }
      const panel = sub.getBoundingClientRect()
      // Touch the parent on either side so crossing to the flyout needs no diagonal detour.
      const right = parent.right - 1
      const left = parent.left - panel.width + 1
      const x = right + panel.width <= w - EDGE || (left < EDGE && w - parent.right > parent.left) ? right : left
      const inset = sub.firstElementChild instanceof HTMLElement ? sub.firstElementChild.offsetTop : 0
      sub.style.left = fit(x, panel.width, w) + 'px'
      sub.style.top = fit(Math.max(row.top, parent.top) - inset, panel.height, h) + 'px'
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(menu)
    if (sub) observer.observe(sub)
    menu.addEventListener('scroll', place)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      menu.removeEventListener('scroll', place)
      window.removeEventListener('resize', place)
    }
  }, [props.x, props.y, openSub])

  useEffect(() => {
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !subRef.current?.contains(e.target as Node)) props.onClose() }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); props.onClose() }
      const flat = props.nodes.filter((n) => n.kind !== 'sep')
      if (e.key === 'ArrowDown') { e.preventDefault(); setFocusIdx((i) => (i + 1) % flat.length) }
      if (e.key === 'ArrowUp') { e.preventDefault(); setFocusIdx((i) => (i <= 0 ? flat.length - 1 : i - 1)) }
      if (e.key === 'Enter' && focusIdx >= 0 && flat[focusIdx]?.id) { props.onCommand(flat[focusIdx].id); props.onClose() }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.nodes, focusIdx, props.onClose])

  const flat = props.nodes.filter((n) => n.kind !== 'sep')

  const renderNode = (n: MenuNode, i: number) => {
    if (n.kind === 'sep') return <div key={i} className="konai-ctx-sep" />
    const isSub = n.kind === 'submenu'
    const cls = 'konai-ctx-row' + (n.disabled ? ' disabled' : '') + (n.danger ? ' danger' : '') + (flat[focusIdx] === n ? ' focus' : '')
    return (
      <div
        key={n.id || i}
        className={cls}
        onMouseEnter={(e) => { setOpenSub(isSub ? { node: n, row: e.currentTarget } : null); setFocusIdx(flat.indexOf(n)) }}
        onClick={(e) => {
          e.stopPropagation()
          if (isSub) { setOpenSub({ node: n, row: e.currentTarget }); return }
          if (n.id) props.onCommand(n.id)
          props.onClose()
        }}
      >
        {n.icon ? <span className="konai-ctx-icon"><Icon name={n.icon} /></span> : <span className="konai-ctx-icon" />}
        <span className="konai-ctx-label">{n.label}</span>
        {n.shortcut ? <span className="konai-ctx-short">{n.shortcut}</span> : null}
        {isSub ? <span className="konai-ctx-caret">▶</span> : null}
      </div>
    )
  }

  return (
    <>
      <div ref={ref} className="konai-ctx" onMouseDown={(e) => e.stopPropagation()}>
        {props.title ? <div className="konai-ctx-title">{props.title}</div> : null}
        {props.nodes.map(renderNode)}
      </div>
      {openSub && <div key={openSub.node.id} ref={subRef} className="konai-ctx-sub" onMouseDown={(e) => e.stopPropagation()}>
      {(openSub.node.children || []).map((c, i) => (
        c.kind === 'sep' ? <div key={i} className="konai-ctx-sep" /> : (
          <div key={c.id || i} className={'konai-ctx-row' + (c.disabled ? ' disabled' : '')}
            onClick={() => { if (c.id) props.onCommand(c.id); props.onClose() }}>
            {c.icon ? <span className="konai-ctx-icon"><Icon name={c.icon} /></span> : <span className="konai-ctx-icon" />}
            <span className="konai-ctx-label">{c.label}</span>
          </div>
        )
      ))}
      </div>}
    </>
  )
}
