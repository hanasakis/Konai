import React, { useEffect, useState } from 'react'
import type { QuickOpenItem } from '@shared/types'

interface Props {
  folder: string | null
  query: string
  recentPaths: string[]
  activePath: string
  onOpenFile: (path: string) => void
}

type Match = Pick<QuickOpenItem, 'path' | 'name' | 'dir'>
type Listing = { folder: string; term: string; items: Match[] | null }

export function SidebarFileMatches({ folder, query, recentPaths, activePath, onOpenFile }: Props) {
  const term = query.trim().toLowerCase()
  const [listing, setListing] = useState<Listing | null>(null)
  useEffect(() => {
    if (!folder || !term) return
    let current = true
    const timer = window.setTimeout(async () => {
      try {
        const items: Match[] = await window.konai.fs.quickOpen(term, folder, true)
        if (current) setListing({ folder, term, items })
      } catch {
        if (current) setListing({ folder, term, items: null })
      }
    }, 160)
    return () => { current = false; window.clearTimeout(timer) }
  }, [folder, term])

  if (!term) return null
  let items: Match[]
  if (folder) {
    if (!listing || listing.folder !== folder || listing.term !== term) return <div className="konai-empty" role="status">正在查找…</div>
    if (!listing.items) return <div className="konai-empty" role="status">无法读取文件夹</div>
    items = listing.items
  } else {
    items = []
    const seen = new Set<string>()
    for (const path of [activePath, ...recentPaths]) {
      if (!path) continue
      const normalized = path.replace(/\\/g, '/')
      const key = normalized.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      const name = path.slice(normalized.lastIndexOf('/') + 1)
      if (name.toLowerCase().includes(term)) items.push({ path, name, dir: path.slice(0, path.length - name.length) })
    }
  }
  if (!items.length) return <div className="konai-empty" role="status">没有匹配的文件</div>
  return <>{items.map(({ path, name, dir }) => {
    const location = folder ? dir.slice(folder.replace(/[\\/]+$/, '').length).replace(/^[\\/]+/, '') : dir
    return <button type="button" key={path} title={path} aria-current={path === activePath ? 'page' : undefined}
      className={'konai-file-row konai-file-match' + (path === activePath ? ' active' : '')} onClick={() => onOpenFile(path)}>
      <span aria-hidden="true" /><span className="name">{name}</span>{location && <span className="meta">{location}</span>}
    </button>
  })}</>
}
