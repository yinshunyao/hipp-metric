import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { PreAnno, SampleObject } from '../types'
import { mediaUrl } from '../api/client'
import { objectConfText } from '../sampleDisplay'
import { ZOOM_MAX, ZOOM_MIN, ZOOM_STEP, clampZoom } from '../hooks/useZoomShortcuts'

export { ZOOM_MAX, ZOOM_MIN, ZOOM_STEP, clampZoom }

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

type DragMode = 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

const HANDLE_MODES: DragMode[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

export default function ImageBoxes({
  image,
  objects,
  preAnnos = [],
  activeId,
  activePreIndex = null,
  onSelect,
  onSelectPreAnno,
  editable,
  creating,
  showBoxes = true,
  showLabels = true,
  showPreAnnos = true,
  showConf = false,
  zoom,
  onZoomChange,
  boxWidth,
  imageFilter,
  onBoxChange,
  onCreateBox,
  onDeleteBox,
}: {
  image: { url?: string; path?: string }
  objects: SampleObject[]
  /** 预标注只读灰框 */
  preAnnos?: PreAnno[]
  activeId?: string | null
  /** 当前选中的预标注下标（预标注只读，可选中后复制为新框） */
  activePreIndex?: number | null
  onSelect?: (id: string) => void
  onSelectPreAnno?: (index: number) => void
  editable?: boolean
  /** 新建框模式：在空白处拖拽松手生成矩形 */
  creating?: boolean
  showBoxes?: boolean
  showLabels?: boolean
  showPreAnnos?: boolean
  /** 标签追加检测/分类置信度（阈值显示），默认关闭 */
  showConf?: boolean
  /** 缩放倍率（1 = 适应窗口完整展示）；不传则组件内部自管 */
  zoom?: number
  onZoomChange?: (z: number) => void
  /** 框线宽度（px），由审核页「框线粗细」配置传入 */
  boxWidth?: number
  /** 图片 CSS filter（亮度/对比度），只作用于底图，不影响框 */
  imageFilter?: string
  onBoxChange?: (id: string, next: Rect) => void
  onCreateBox?: (box: Rect) => void
  /** 悬停时显示删除图标 */
  onDeleteBox?: (id: string) => void
}) {
  const src = mediaUrl(image.path, image.url)
  const imgRef = useRef<HTMLImageElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const [natural, setNatural] = useState({ w: 1, h: 1 })
  const [fit, setFit] = useState({ w: 1, h: 1 })
  const [innerZoom, setInnerZoom] = useState(1)
  const [draft, setDraft] = useState<Rect | null>(null)
  const drag = useRef<{
    id: string
    mode: DragMode
    startX: number
    startY: number
    orig: Rect
  } | null>(null)
  const createDrag = useRef<{ x0: number; y0: number } | null>(null)
  const prevZoom = useRef(1)

  // 受控优先：外部传 zoom 时以外部为准
  const zoomValue = zoom ?? innerZoom
  const setZoom = useCallback(
    (z: number) => {
      const next = clampZoom(z)
      if (onZoomChange) onZoomChange(next)
      else setInnerZoom(next)
    },
    [onZoomChange],
  )

  // 滚轮缩放（Ctrl/⌘ + 滚轮）
  const onWheel = useCallback(
    (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      setZoom(zoomValue * (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP))
    },
    [zoomValue, setZoom],
  )

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [onWheel])

  // 容器尺寸：用于「适应窗口」基准
  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const update = () => {
      setFit({ w: el.clientWidth || 1, h: el.clientHeight || 1 })
    }
    update()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update)
      return () => window.removeEventListener('resize', update)
    }
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // 适应窗口的显示尺寸（zoom=1 时完整展示整图）
  const display = useMemo(() => {
    const s = Math.min(fit.w / natural.w, fit.h / natural.h)
    const w = natural.w * s
    const h = natural.h * s
    return { w, h }
  }, [fit, natural])

  // 实际渲染尺寸（缩放后）
  const renderSize = useMemo(
    () => ({ w: display.w * zoomValue, h: display.h * zoomValue }),
    [display, zoomValue],
  )

  const scale = useMemo(() => {
    return {
      x: renderSize.w / natural.w,
      y: renderSize.h / natural.h,
    }
  }, [renderSize, natural])

  // 缩放后保持视口中心对应的图像位置不变（图片小于视口时由 flex 居中，无需调整）
  useLayoutEffect(() => {
    const el = wrapRef.current
    const prev = prevZoom.current
    prevZoom.current = zoomValue
    if (!el || prev === zoomValue || prev <= 0) return
    const ratio = zoomValue / prev
    if (el.scrollWidth > el.clientWidth) {
      el.scrollLeft =
        (el.scrollLeft + el.clientWidth / 2) * ratio - el.clientWidth / 2
    }
    if (el.scrollHeight > el.clientHeight) {
      el.scrollTop =
        (el.scrollTop + el.clientHeight / 2) * ratio - el.clientHeight / 2
    }
  }, [zoomValue])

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

  /** 拖动框：主体=平移，四角/四边手柄=改大小（细长框也能可靠平移） */
  function beginDrag(e: React.MouseEvent, o: SampleObject, mode: DragMode) {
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
    drag.current = { id: o.id, mode, startX: pt.x, startY: pt.y, orig: { x1, y1, x2, y2 } }
    const onMove = (ev: MouseEvent) => {
      const d = drag.current
      if (!d) return
      const p = toImage(ev.clientX, ev.clientY)
      const dx = p.x - d.startX
      const dy = p.y - d.startY
      const { x1: ox1, y1: oy1, x2: ox2, y2: oy2 } = d.orig
      if (d.mode === 'move') {
        onBoxChange(d.id, {
          x1: ox1 + dx,
          y1: oy1 + dy,
          x2: ox2 + dx,
          y2: oy2 + dy,
        })
        return
      }
      const next = { x1: ox1, y1: oy1, x2: ox2, y2: oy2 }
      if (d.mode.includes('w')) next.x1 = ox1 + dx
      if (d.mode.includes('e')) next.x2 = ox2 + dx
      if (d.mode.includes('n')) next.y1 = oy1 + dy
      if (d.mode.includes('s')) next.y2 = oy2 + dy
      onBoxChange(d.id, next)
    }
    const onUp = () => {
      drag.current = null
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <div
      ref={wrapRef}
      className={`canvas-wrap${creating ? ' creating' : ''}`}
      style={
        {
          '--box-w': `${boxWidth ?? 2}px`,
          ...(creating ? { cursor: 'crosshair' } : {}),
        } as React.CSSProperties
      }
    >
      {src ? (
        <div
          className="canvas-inner"
          style={{
            position: 'relative',
            display: 'inline-block',
            width: renderSize.w,
            height: renderSize.h,
          }}
        >
          <img
            ref={imgRef}
            className="base"
            src={src}
            alt=""
            onLoad={(e) => {
              const el = e.currentTarget
              setNatural({ w: el.naturalWidth || 1, h: el.naturalHeight || 1 })
            }}
            style={{
              width: renderSize.w,
              height: renderSize.h,
              filter: imageFilter || undefined,
            }}
            draggable={false}
          />
          <div
            className={`box-layer${creating ? ' creating' : ''}`}
            style={{ width: renderSize.w, height: renderSize.h }}
            onMouseDown={startCreate}
          >
            {showPreAnnos &&
              preAnnos.map((pa, idx) => {
                const bb = pa.bbox
                if (!bb || bb.length < 4) return null
                const x1 = Number(bb[0])
                const y1 = Number(bb[1])
                const x2 = Number(bb[2])
                const y2 = Number(bb[3])
                if ([x1, y1, x2, y2].some((n) => Number.isNaN(n))) return null
                const left = Math.min(x1, x2)
                const top = Math.min(y1, y2)
                const width = Math.abs(x2 - x1)
                const height = Math.abs(y2 - y1)
                const label = (pa.name || '').trim()
                const labelInside = top * scale.y < 18
                const style = {
                  left: left * scale.x,
                  top: top * scale.y,
                  width: Math.max(2, width * scale.x),
                  height: Math.max(2, height * scale.y),
                }
                return (
                  <div
                    key={`pre-${idx}-${label}-${left}-${top}`}
                    className={`box pre-anno${
                      activePreIndex === idx ? ' active' : ''
                    }`}
                    style={{
                      ...style,
                      // 仅在提供了选中回调时可点（未提供时保持只读穿透）
                      pointerEvents:
                        onSelectPreAnno && !creating ? 'auto' : 'none',
                    }}
                    title={
                      label
                        ? `预标注 · ${label}（点击选中，⌘D 复制为新框）`
                        : '预标注（点击选中，⌘D 复制为新框）'
                    }
                    onClick={(e) => {
                      e.stopPropagation()
                      onSelectPreAnno?.(idx)
                    }}
                  >
                    {showLabels && label && (
                      <span
                        className={`box-label${labelInside ? ' inside' : ''}`}
                      >
                        {label}
                      </span>
                    )}
                  </div>
                )
              })}
            {showBoxes &&
              objects.map((o) => {
                const b = boxOf(o)
                if (!b) return null
                const label = (o.review_name || o.pred_name || '').trim()
                const conf = showConf ? objectConfText(o) : ''
                const labelText = [label, conf].filter(Boolean).join(' · ')
                const labelInside = b.top * scale.y < 18
                const bw = Math.max(2, b.width * scale.x)
                const bh = Math.max(2, b.height * scale.y)
                const style = {
                  left: b.left * scale.x,
                  top: b.top * scale.y,
                  width: bw,
                  height: bh,
                }
                // 细长框只给四角手柄，避免整条框被手柄盖住导致拖不动
                const handles = HANDLE_MODES.filter(
                  (m) => m.length === 2 || (bw >= 28 && bh >= 28),
                )
                return (
                  <div
                    key={o.id}
                    className={`box${activeId === o.id ? ' active' : ''}${editable ? ' editable' : ''}`}
                    style={style}
                    title={labelText}
                    onClick={(e) => {
                      e.stopPropagation()
                      onSelect?.(o.id)
                    }}
                    onMouseDown={(e) => beginDrag(e, o, 'move')}
                  >
                    {showLabels && labelText && (
                      <span
                        className={`box-label${labelInside ? ' inside' : ''}`}
                      >
                        {labelText}
                      </span>
                    )}
                    {/* 缩放手柄/删除图标常态隐藏，悬停该框时才由 CSS 显示 */}
                    {editable && !creating &&
                      handles.map((m) => (
                        <span
                          key={m}
                          className={`box-handle ${m}`}
                          onMouseDown={(e) => beginDrag(e, o, m)}
                          onClick={(e) => e.stopPropagation()}
                        />
                      ))}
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
