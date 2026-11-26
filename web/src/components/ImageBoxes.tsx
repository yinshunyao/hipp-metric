import { useMemo, useRef, useState } from 'react'
import { SampleObject } from '../types'
import { mediaUrl } from '../api/client'

function boxOf(o: SampleObject) {
  const x1 = o.review_x1 ?? o.x1
  const y1 = o.review_y1 ?? o.y1
  const x2 = o.review_x2 ?? o.x2
  const y2 = o.review_y2 ?? o.y2
  if (
    x1 == null ||
    y1 == null ||
    x2 == null ||
    y2 == null ||
    Number.isNaN(Number(x1))
  ) {
    return null
  }
  return {
    left: Math.min(Number(x1), Number(x2)),
    top: Math.min(Number(y1), Number(y2)),
    width: Math.abs(Number(x2) - Number(x1)),
    height: Math.abs(Number(y2) - Number(y1)),
  }
}

type Rect = { x1: number; y1: number; x2: number; y2: number }

export default function ImageBoxes({
  image,
  objects,
  activeId,
  onSelect,
  editable,
  creating,
  showBoxes = true,
  showLabels = true,
  onBoxChange,
  onCreateBox,
  onDeleteBox,
}: {
  image: { url?: string; path?: string }
  objects: SampleObject[]
  activeId?: string | null
  onSelect?: (id: string) => void
  editable?: boolean
  /** 新建框模式：在空白处拖拽松手生成矩形 */
  creating?: boolean
  showBoxes?: boolean
  showLabels?: boolean
  onBoxChange?: (id: string, next: Rect) => void
  onCreateBox?: (box: Rect) => void
  /** 悬停时显示删除图标 */
  onDeleteBox?: (id: string) => void
}) {
  const src = mediaUrl(image.path, image.url)
  const imgRef = useRef<HTMLImageElement>(null)
  const [natural, setNatural] = useState({ w: 1, h: 1 })
  const [display, setDisplay] = useState({ w: 1, h: 1 })
  const [draft, setDraft] = useState<Rect | null>(null)
  const drag = useRef<{
    id: string
    mode: 'move' | 'resize'
    startX: number
    startY: number
    orig: Rect
  } | null>(null)
  const createDrag = useRef<{ x0: number; y0: number } | null>(null)

  const scale = useMemo(() => {
    return {
      x: display.w / natural.w,
      y: display.h / natural.h,
    }
  }, [display, natural])

  function toImage(clientX: number, clientY: number) {
    const rect = imgRef.current!.getBoundingClientRect()
    const x = (clientX - rect.left) / scale.x
    const y = (clientY - rect.top) / scale.y
    return {
      x: Math.max(0, Math.min(natural.w, x)),
      y: Math.max(0, Math.min(natural.h, y)),
    }
  }

  function startCreate(e: React.MouseEvent) {
    if (!creating || !onCreateBox || !imgRef.current) return
    e.preventDefault()
    e.stopPropagation()
    const p = toImage(e.clientX, e.clientY)
    createDrag.current = { x0: p.x, y0: p.y }
    setDraft({ x1: p.x, y1: p.y, x2: p.x, y2: p.y })
    const onMove = (ev: MouseEvent) => {
      if (!createDrag.current) return
      const q = toImage(ev.clientX, ev.clientY)
      setDraft({
        x1: createDrag.current.x0,
        y1: createDrag.current.y0,
        x2: q.x,
        y2: q.y,
      })
    }
    const onUp = (ev: MouseEvent) => {
      const origin = createDrag.current
      createDrag.current = null
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      if (!origin) {
        setDraft(null)
        return
      }
      const q = toImage(ev.clientX, ev.clientY)
      const x1 = Math.min(origin.x0, q.x)
      const y1 = Math.min(origin.y0, q.y)
      const x2 = Math.max(origin.x0, q.x)
      const y2 = Math.max(origin.y0, q.y)
      setDraft(null)
      if (x2 - x1 < 2 || y2 - y1 < 2) return
      onCreateBox({ x1, y1, x2, y2 })
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const draftStyle = draft
    ? {
        left: Math.min(draft.x1, draft.x2) * scale.x,
        top: Math.min(draft.y1, draft.y2) * scale.y,
        width: Math.max(2, Math.abs(draft.x2 - draft.x1) * scale.x),
        height: Math.max(2, Math.abs(draft.y2 - draft.y1) * scale.y),
      }
    : null

  return (
    <div
      className={`canvas-wrap${creating ? ' creating' : ''}`}
      style={creating ? { cursor: 'crosshair' } : undefined}
    >
      {src ? (
        <div style={{ position: 'relative', display: 'inline-block' }}>
          <img
            ref={imgRef}
            className="base"
            src={src}
            alt=""
            onLoad={(e) => {
              const el = e.currentTarget
              setNatural({ w: el.naturalWidth || 1, h: el.naturalHeight || 1 })
              setDisplay({ w: el.clientWidth || 1, h: el.clientHeight || 1 })
            }}
            draggable={false}
          />
          <div
            className={`box-layer${creating ? ' creating' : ''}`}
            style={{ width: display.w, height: display.h }}
            onMouseDown={startCreate}
          >
            {showBoxes &&
              objects.map((o) => {
                const b = boxOf(o)
                if (!b) return null
                const label = (o.review_name || o.pred_name || '').trim()
                const style = {
                  left: b.left * scale.x,
                  top: b.top * scale.y,
                  width: Math.max(2, b.width * scale.x),
                  height: Math.max(2, b.height * scale.y),
                }
                return (
                  <div
                    key={o.id}
                    className={`box${activeId === o.id ? ' active' : ''}`}
                    style={style}
                    title={label}
                    onClick={(e) => {
                      e.stopPropagation()
                      onSelect?.(o.id)
                    }}
                    onMouseDown={(e) => {
                      if (creating) {
                        e.stopPropagation()
                        return
                      }
                      if (!editable || !onBoxChange) return
                      e.preventDefault()
                      e.stopPropagation()
                      onSelect?.(o.id)
                      const x1 = Number(o.review_x1 ?? o.x1)
                      const y1 = Number(o.review_y1 ?? o.y1)
                      const x2 = Number(o.review_x2 ?? o.x2)
                      const y2 = Number(o.review_y2 ?? o.y2)
                      const pt = toImage(e.clientX, e.clientY)
                      const nearRight =
                        Math.abs(pt.x - Math.max(x1, x2)) < 12 / scale.x
                      const nearBottom =
                        Math.abs(pt.y - Math.max(y1, y2)) < 12 / scale.y
                      drag.current = {
                        id: o.id,
                        mode: nearRight || nearBottom ? 'resize' : 'move',
                        startX: pt.x,
                        startY: pt.y,
                        orig: { x1, y1, x2, y2 },
                      }
                      const onMove = (ev: MouseEvent) => {
                        if (!drag.current) return
                        const p = toImage(ev.clientX, ev.clientY)
                        const d = drag.current
                        const dx = p.x - d.startX
                        const dy = p.y - d.startY
                        if (d.mode === 'move') {
                          onBoxChange(d.id, {
                            x1: d.orig.x1 + dx,
                            y1: d.orig.y1 + dy,
                            x2: d.orig.x2 + dx,
                            y2: d.orig.y2 + dy,
                          })
                        } else {
                          onBoxChange(d.id, {
                            x1: d.orig.x1,
                            y1: d.orig.y1,
                            x2: d.orig.x2 + dx,
                            y2: d.orig.y2 + dy,
                          })
                        }
                      }
                      const onUp = () => {
                        drag.current = null
                        window.removeEventListener('mousemove', onMove)
                        window.removeEventListener('mouseup', onUp)
                      }
                      window.addEventListener('mousemove', onMove)
                      window.addEventListener('mouseup', onUp)
                    }}
                  >
                    {showLabels && label && (
                      <span className="box-label">{label}</span>
                    )}
                    {onDeleteBox && !creating && (
                      <button
                        type="button"
                        className="box-del"
                        aria-label="删除框"
                        title="删除"
                        onClick={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          onDeleteBox(o.id)
                        }}
                        onMouseDown={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                        }}
                      >
                        ×
                      </button>
                    )}
                  </div>
                )
              })}
            {showBoxes && draftStyle && (
              <div className="box draft" style={draftStyle} />
            )}
          </div>
        </div>
      ) : (
        <div style={{ color: '#aaa', padding: 24 }}>无图片</div>
      )}
    </div>
  )
}
