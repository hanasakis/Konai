
import React, { useEffect, useRef, useState } from 'react'
import { FileEntry } from '@shared/types'

interface Props {
  folder: string | null
  files: FileEntry[]
  activePath: string
  config: any
  outline: Array<{ level: number; text: string; line: number; from: number; id: string }>
  tab: 'file' | 'outline'
  onTab: (t: 'file' | 'outline') => void
  onOpenFile: (path: string) => void
  onNavigate: (path: string) => void
  onRefresh: () => void
  onNewFile: (dir: string, name: string) => void
  onNewFolder: (dir: string, name: string) => void
  onRename: (oldPath: string, newPath: string) => void
  onDelete: (paths: string[]) => void
  onJumpLine: (line: number) => void
}

function fmtTime(ms: number): string {
  if (!ms) return ''
  const d = new Date(ms)
  const now = new Date()
  const diff = now.getTime() - ms
  if (diff < 60 * 60 * 1000) return Math.max(1, Math.round(diff / 60000)) + ' 分钟前'
  if (diff < 24 * 60 * 60 * 1000) return Math.round(diff / 3600000) + ' 小时前'
  return d.toLocaleDateString()
}

export function Sidebar(props: Props) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [children, setChildren] = useState<Record<string, FileEntry[]>>({})
  const [creating, setCreating] = useState<null | 'file' | 'folder'>(null)
  const [name, setName] = useState('')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameVal, setRenameVal] = useState('')
  const [menuFor, setMenuFor] = useState<{ path: string; x: number; y: number } | null>(null)
  const menuNode = useRef<HTMLDivElement>(null)
  const menuOwner = useRef<HTMLElement | null>(null)

  useEffect(() => { setMenuFor(null); setCreating(null); setRenaming(null) }, [props.folder, props.tab, props.config.sidebarVisible])

  useEffect(() => {
    if (!menuFor) return
    menuNode.current?.querySelector('button')?.focus({ preventScroll: true })
    const outside = (e: PointerEvent) => {
      if (!menuNode.current?.contains(e.target as Node)) setMenuFor(null)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setMenuFor(null)
        menuOwner.current?.focus({ preventScroll: true })
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [menuFor])

  const toggle = async (e: FileEntry) => {
    if (!e.isDir) { props.onOpenFile(e.path); return }
    const next = { ...expanded, [e.path]: !expanded[e.path] }
    setExpanded(next)
    if (next[e.path] && !children[e.path]) {
      const list = await window.konai.fs.listDir(e.path)
      setChildren((c) => ({ ...c, [e.path]: list }))
    }
  }

  const submitCreate = async () => {
    if (!name.trim() || !props.folder) return
    if (creating === 'file') await props.onNewFile(props.folder, name.trim())
    else if (creating === 'folder') await props.onNewFolder(props.folder, name.trim())
    setCreating(null); setName('')
  }

  const submitRename = async () => {
    if (!renaming || !renameVal.trim()) return
    const dir = renaming.replace(/[\\/][^\\/]*$/, '')
    await props.onRename(renaming, dir + '\\' + renameVal.trim())
    setRenaming(null); setRenameVal('')
  }

  const renderEntries = (entries: FileEntry[], depth: number): React.ReactNode => {
    return entries.map((e) => {
      const isOpen = !!expanded[e.path]
      const kids = children[e.path]
      return (
        <div key={e.path}>
          <div
            className={'konai-file-row' + (e.isDir ? ' dir' : '') + (props.activePath === e.path ? ' active' : '')}
            role="button" tabIndex={renaming === e.path ? -1 : 0}
            aria-expanded={e.isDir ? isOpen : undefined}
            aria-current={props.activePath === e.path ? 'page' : undefined}
            style={{ paddingLeft: 10 + depth * 12 }}
            onClick={() => toggle(e)}
            onKeyDown={(ev) => {
              if (ev.target !== ev.currentTarget) return
              if (ev.key === 'Enter' || ev.key === ' ' || (e.isDir && ((ev.key === 'ArrowRight' && !isOpen) || (ev.key === 'ArrowLeft' && isOpen)))) {
                ev.preventDefault(); void toggle(e)
              }
            }}
            onContextMenu={(ev) => {
              ev.preventDefault()
              const r = ev.currentTarget.getBoundingClientRect()
              menuOwner.current = ev.currentTarget
              setMenuFor({ path: e.path, x: ev.clientX || r.left + 8, y: ev.clientY || r.bottom })
            }}
            title={e.path}
          >
            <span>{e.isDir ? (isOpen ? '▾' : '▸') : '‹›'}</span>
            {renaming === e.path ? (
              <input className="konai-input" autoFocus value={renameVal} onChange={(ev) => setRenameVal(ev.target.value)}
                onClick={(ev) => ev.stopPropagation()}
                onBlur={submitRename}
                onKeyDown={(ev) => { if (ev.key === 'Enter') submitRename(); if (ev.key === 'Escape') setRenaming(null) }} />
            ) : (
              <span className="name">{e.name}</span>
            )}
            <span className="meta">{e.isDir ? '' : fmtTime(e.mtime)}</span>
          </div>
          {menuFor?.path === e.path ? (
            <div ref={menuNode} className="konai-menu-dropdown konai-file-menu" role="group" aria-label={e.name}
              style={{ left: Math.max(4, Math.min(menuFor.x, window.innerWidth - 168)), top: Math.max(4, Math.min(menuFor.y, window.innerHeight - (e.isDir ? 148 : 180))) }}
              onBlur={(ev) => { if (ev.relatedTarget && !ev.currentTarget.contains(ev.relatedTarget as Node)) setMenuFor(null) }}>
              {!e.isDir ? <button type="button" className="konai-menu-row" onClick={() => { props.onOpenFile(e.path); setMenuFor(null) }}>打开</button> : null}
              <button type="button" className="konai-menu-row" onClick={() => { setCreating('file'); setMenuFor(null) }}>新建文件</button>
              <button type="button" className="konai-menu-row" onClick={() => { setCreating('folder'); setMenuFor(null) }}>新建文件夹</button>
              <button type="button" className="konai-menu-row" onClick={() => { setRenaming(e.path); setRenameVal(e.name); setMenuFor(null) }}>重命名</button>
              <button type="button" className="konai-menu-row" onClick={() => { props.onDelete([e.path]); setMenuFor(null) }}>删除</button>
            </div>
          ) : null}
          {e.isDir && isOpen ? renderEntries(kids || [], depth + 1) : null}
        </div>
      )
    })
  }

  return (
    <div className={'konai-sidebar' + (props.config.sidebarVisible ? '' : ' hidden')} style={{ ['--konai-sidebar-width' as any]: (props.config.sidebarWidth || 260) + 'px' }}>
      <div className="konai-sidebar-tabs" role="group" aria-label="侧栏视图">
        <button type="button" aria-pressed={props.tab === 'file'} className={'konai-sidebar-tab' + (props.tab === 'file' ? ' active' : '')} onClick={() => props.onTab('file')}>文件</button>
        <button type="button" aria-pressed={props.tab === 'outline'} className={'konai-sidebar-tab' + (props.tab === 'outline' ? ' active' : '')} onClick={() => props.onTab('outline')}>大纲</button>
      </div>
      {props.tab === 'file' ? (
        <>
          {props.folder && <div className="konai-sidebar-tools">
            <button className="konai-icon-btn" title="上级目录" onClick={() => { if (props.folder) props.onNavigate(props.folder.replace(/[\\/][^\\/]*$/, '')) }}>↑</button>
            <button className="konai-icon-btn" title="新建文件" onClick={() => setCreating('file')}>＋文件</button>
            <button className="konai-icon-btn" title="新建文件夹" onClick={() => setCreating('folder')}>＋夹</button>
            <span className="spacer" />
            <button className="konai-icon-btn" title="刷新" onClick={props.onRefresh}>⟳</button>
          </div>}
          {creating ? (
            <div style={{ padding: 6 }}>
              <input className="konai-input" autoFocus placeholder={creating === 'file' ? '文件名.md' : '文件夹名'} value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') submitCreate(); if (e.key === 'Escape') setCreating(null) }} />
            </div>
          ) : null}
          <div className="konai-file-list">
            {props.folder ? renderEntries(props.files, 0) : <div className="konai-empty"><button className="konai-btn" onClick={async () => {
              const folder = await window.konai.app.pickFolder()
              if (folder) props.onNavigate(folder)
            }}>打开文件夹…</button></div>}
          </div>
        </>
      ) : (
        <div className="konai-outline-list">
          {props.outline.length ? props.outline.map((o) => (
            <button type="button" key={o.id + o.line} className={'konai-outline-item konai-outline-h' + o.level} onClick={() => props.onJumpLine(o.line)} title={o.text}>
              {o.text}
            </button>
          )) : <div className="konai-empty">无标题</div>}
        </div>
      )}
    </div>
  )
}
