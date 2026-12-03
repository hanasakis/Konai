import React, { useLayoutEffect, useRef } from 'react'

export type SaveChoice = 'save' | 'discard' | 'cancel'

export function SaveChangesDialog({ name, path, onChoose }: {
  name: string; path: string; onChoose: (choice: SaveChoice) => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const saveRef = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const dialog = dialogRef.current!
    dialog.showModal()
    saveRef.current?.focus({ preventScroll: true })
    return () => dialog.close()
  }, [])

  return (
    <dialog ref={dialogRef} className="konai-save-dialog" role="alertdialog" aria-modal="true"
      aria-labelledby="save-changes-title" aria-describedby="save-changes-file save-changes-description"
      onCancel={event => { event.preventDefault(); onChoose('cancel') }}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.key !== 'Tab') return
        const buttons = event.currentTarget.querySelectorAll('button')
        const first = buttons[0], last = buttons[buttons.length - 1]
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
      }}>
      <div className="konai-save-body">
        <div className="konai-save-brand" aria-label="Konai"><span aria-hidden="true" />Konai</div>
        <h2 id="save-changes-title">关闭前保存更改？</h2>
        <p id="save-changes-description">放弃更改后，本次未保存的内容将丢失。</p>
        <div className="konai-save-file">
          <svg aria-hidden="true" width="25" height="29" viewBox="0 0 24 28" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round">
            <path d="M5 2.5h9l5.5 5.5v16.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-21a1 1 0 0 1 1-1Z M14 3v5.5h5 M8 14h7 M8 18h5"/>
          </svg>
          <div className="konai-save-location">
            <strong id="save-changes-file">{name}</strong>
            <span title={path || undefined}>{path || '尚未选择保存位置'}</span>
          </div>
        </div>
      </div>
      <div className="konai-save-actions">
        <button type="button" className="konai-btn discard" onClick={() => onChoose('discard')}>放弃更改</button>
        <button type="button" className="konai-btn" onClick={() => onChoose('cancel')}>取消</button>
        <button ref={saveRef} type="button" className="konai-btn primary" onClick={() => onChoose('save')}>保存</button>
      </div>
    </dialog>
  )
}
