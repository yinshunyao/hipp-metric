import { useEffect, useMemo, useRef, useState } from 'react'
import { Modal, Space, Button } from 'antd'
import { mediaUrl } from '../api/client'
import { objectConfText } from '../sampleDisplay'
import { PreAnno, SampleObject } from '../types'

type View = { zoom: number; tx: number; ty: number }

const MIN_ZOOM = 0.1
const MAX_ZOOM = 8

function clampView(
  v: View,
  vp: { w: number; h: number },
  fit: number,
  natural: { w: number; h: number },
): View {
  if (!fit || !natural.w || !natural.h) return v
  const sw = natural.w * fit * v.zoom
  const sh = natural.h * fit * v.zoom
  const tx =
    sw <= vp.w ? (vp.w - sw) / 2 : Math.min(0, Math.max(vp.w - sw, v.tx))
  const ty =
    sh <= vp.h ? (vp.h - sh) / 2 : Math.min(0, Math.max(vp.h - sh, v.ty))
  return { ...v, tx, ty }
}

function centerView(
  zoom: number,
  vp: { w: number; h: number },
  fit: number,
  natural: { w: number; h: number },
): View {
  const sw = natural.w * fit * zoom
  const sh = natural.h * fit * zoom
  return { zoom, tx: (vp.w - sw) / 2, ty: (vp.h - sh) / 2 }
}

export default function LargeImageModal({
  open,
  onClose,
  image,
  object,
  objects,
  preAnnos = [],
  showPreAnnos = true,
  showConf = false,
  boxWidth,
  imageFilter,
  onPrev,
  onNext,
}: {
  open: boolean
  onClose: () => void
  image: { url?: string; path?: string }
  object: SampleObject | null
  objects: SampleObject[]
  preAnnos?: PreAnno[]
  showPreAnnos?: boolean
  /** 标签追加检测/分类置信度（阈值显示） */
  showConf?: boolean
  /** 框线宽度（px），与审核画布的「框线粗细」配置一致 */
  boxWidth?: number
  /** 图片 CSS filter（亮度/对比度），只作用于底图 */
  imageFilter?: string
  onPrev: () => void
  onNext: () => void
}) {
  const src = mediaUrl(image.path, image.url)
  const [natural, setNatural] = useState({ w: 0, h: 0 })
  const [vp, setVp] = useState({ w: 0, h: 0 })
  const [view, setView] = useState<View>({ zoom: 1, tx: 0, ty: 0 })
  const [dragging, setDragging] = useState(false)
  const [showBoxes, setShowBoxes] = useState(true)
  const [showLabels, setShowLabels] = useState(true)
  const [preVisible, setPreVisible] = useState(showPreAnnos)
  const viewportRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(
    null,
  )

  // 打开大图时预先取原图尺寸（不要等渲染里的 <img>，否则包装层不显示时永远不会触发加载）
  useEffect(() => {
    setNatural({ w: 0, h: 0 })
    if (!open || !src) return
    let cancelled = false
    const img = new Image()
    img.onload = () => {
      if (!cancelled) {
        setNatural({ w: img.naturalWidth || 0, h: img.naturalHeight || 0 })
      }
    }
    img.src = src
    return () => {
      cancelled = true
    }
  }, [src, open])

  // 铺满视口（不放大超过 100%，保证像素与审核画布一致）
  const fit = useMemo(() => {
    if (!natural.w || !natural.h || !vp.w || !vp.h) return 0
    return Math.min(vp.w / natural.w, vp.h / natural.h, 1)
  }, [natural, vp])

  // 换图 / 视口变化时回到 100% 居中
  const resetKey = `${open}|${object?.id || ''}|${src}|${vp.w}x${vp.h}|${fit.toFixed(6)}`
  const lastResetKey = useRef('')
  useEffect(() => {
    if (!open || !fit) return
    if (lastResetKey.current === resetKey) return
    lastResetKey.current = resetKey
    setView(centerView(1, vp, fit, natural))
  }, [open, fit, resetKey, vp, natural])

  useEffect(() => {
    if (!open) {
      lastResetKey.current = ''
      return
    }
    const el = viewportRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const rect = el.getBoundingClientRect()
      setVp({ w: rect.width, h: rect.height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [open])

  // 滚轮缩放：以鼠标位置为基准（原生监听，保证能 preventDefault）
  const latest = useRef({ vp, fit, natural, view })
  useEffect(() => {
    latest.current = { vp, fit, natural, view }
  })
  useEffect(() => {
    const el = viewportRef.current
    if (!open || !el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const { vp, fit, natural, view } = latest.current
      if (!fit) return
      const rect = el.getBoundingClientRect()
      const px = e.clientX - rect.left
      const py = e.clientY - rect.top
      const z2 = Math.min(
        MAX_ZOOM,
        Math.max(MIN_ZOOM, view.zoom * (e.deltaY > 0 ? 0.87 : 1.15)),
      )
      const f = z2 / view.zoom
      setView(
        clampView(
          {
            zoom: z2,
            tx: px - (px - view.tx) * f,
            ty: py - (py - view.ty) * f,
          },
          vp,
          fit,
          natural,
        ),
      )
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [open])

  // 按钮缩放：以视口中心为基准
  function zoomBy(factor: number) {
    if (!fit) return
    const z2 = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * factor))
    const f = z2 / view.zoom
    const px = vp.w / 2
    const py = vp.h / 2
    setView(
      clampView(
        {
          zoom: z2,
          tx: px - (px - view.tx) * f,
          ty: py - (py - view.ty) * f,
        },
        vp,
        fit,
        natural,
      ),
    )
  }

  function resetView() {
    if (!fit) return
    setView(centerView(1, vp, fit, natural))
  }

  useEffect(() => {
    setPreVisible(showPreAnnos)
  }, [showPreAnnos, open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
        return
      }
      if (e.key === 'ArrowLeft') {
        onPrev()
        return
      }
      if (e.key === 'ArrowRight') {
        onNext()
        return
      }
      const k = e.key.toLowerCase()
      if (k === 'h') {
        e.preventDefault()
        setShowBoxes((v) => !v)
        return
      }
      if (k === 'l') {
        e.preventDefault()
        setShowLabels((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose, onPrev, onNext])

  const x1 = Number(object?.review_x1 ?? object?.x1 ?? 0)
  const y1 = Number(object?.review_y1 ?? object?.y1 ?? 0)
  const x2 = Number(object?.review_x2 ?? object?.x2 ?? 0)
  const y2 = Number(object?.review_y2 ?? object?.y2 ?? 0)
  const label = (object?.review_name || object?.pred_name || '').trim()
  const conf = object && showConf ? objectConfText(object) : ''
  const labelText = [label, conf].filter(Boolean).join(' · ')
  const left = Math.min(x1, x2)
  const top = Math.min(y1, y2)
  const width = Math.abs(x2 - x1)
  const height = Math.abs(y2 - y1)
  const s = fit * view.zoom

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width="100vw"
      style={{ top: 0, maxWidth: '100vw', margin: 0, paddingBottom: 0 }}
      title={object ? object.review_name || object.pred_name : '大图'}
      styles={{
        header: { flex: 'none', margin: 0, padding: '10px 16px' },
        container: {
          height: '100dvh',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: 0,
        },
        body: {
          padding: 0,
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
        },
      }}
    >
      <div style={{ padding: 8, borderBottom: '1px solid #eee', flex: 'none' }}>
        <Space wrap>
          <Button onClick={onPrev}>上一卡</Button>
          <Button onClick={onNext}>下一卡</Button>
          <Button onClick={() => zoomBy(0.8)}>缩小</Button>
          <span>{Math.round(view.zoom * 100)}%</span>
          <Button onClick={() => zoomBy(1.25)}>放大</Button>
          <Button onClick={resetView}>重置</Button>
          <Button type={showBoxes ? 'default' : 'primary'} onClick={() => setShowBoxes((v) => !v)}>
            {showBoxes ? '隐藏框 (H)' : '显示框 (H)'}
          </Button>
          <Button type={showLabels ? 'default' : 'primary'} onClick={() => setShowLabels((v) => !v)}>
            {showLabels ? '隐藏标签 (L)' : '显示标签 (L)'}
          </Button>
          <Button
            type={preVisible ? 'default' : 'primary'}
            onClick={() => setPreVisible((v) => !v)}
          >
            {preVisible ? '隐藏预标注' : '显示预标注'}
          </Button>
          <span style={{ color: '#888' }}>
            {objects.findIndex((o) => o.id === object?.id) + 1}/{objects.length}
          </span>
        </Space>
      </div>
      <div
        ref={viewportRef}
        style={
          {
            flex: 1,
            minHeight: 0,
            overflow: 'hidden',
            position: 'relative',
            background: '#111',
            cursor: dragging ? 'grabbing' : 'grab',
            touchAction: 'none',
            '--box-w': `${boxWidth ?? 2}px`,
          } as React.CSSProperties
        }
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse' && e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          dragRef.current = {
            x: e.clientX,
            y: e.clientY,
            tx: view.tx,
            ty: view.ty,
          }
          setDragging(true)
        }}
        onPointerMove={(e) => {
          const d = dragRef.current
          if (!d) return
          setView((v) =>
            clampView(
              {
                ...v,
                tx: d.tx + (e.clientX - d.x),
                ty: d.ty + (e.clientY - d.y),
              },
              vp,
              fit,
              natural,
            ),
          )
        }}
        onPointerUp={() => {
          dragRef.current = null
          setDragging(false)
        }}
        onPointerCancel={() => {
          dragRef.current = null
          setDragging(false)
        }}
      >
        {src && natural.w > 0 && fit > 0 && (
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width: natural.w,
              height: natural.h,
              transform: `translate(${view.tx}px, ${view.ty}px) scale(${s})`,
              transformOrigin: '0 0',
              willChange: 'transform',
            }}
          >
            <img
              src={src}
              alt=""
              draggable={false}
              style={{
                display: 'block',
                width: natural.w,
                height: natural.h,
                filter: imageFilter || undefined,
                userSelect: 'none',
              }}
            />
            {preVisible &&
              preAnnos.map((pa, idx) => {
                const bb = pa.bbox
                if (!bb || bb.length < 4) return null
                const px1 = Number(bb[0])
                const py1 = Number(bb[1])
                const px2 = Number(bb[2])
                const py2 = Number(bb[3])
                if ([px1, py1, px2, py2].some((n) => Number.isNaN(n))) return null
                const pl = Math.min(px1, px2)
                const pt = Math.min(py1, py2)
                const pw = Math.abs(px2 - px1)
                const ph = Math.abs(py2 - py1)
                const plabel = (pa.name || '').trim()
                return (
                  <div
                    key={`pre-${idx}`}
                    className="box pre-anno"
                    style={{
                      position: 'absolute',
                      left: pl,
                      top: pt,
                      width: pw,
                      height: ph,
                      boxSizing: 'border-box',
                      pointerEvents: 'none',
                    }}
                  >
                    {showLabels && plabel && (
                      <span className="box-label">{plabel}</span>
                    )}
                  </div>
                )
              })}
            {object && showBoxes && (
              <div
                className={`box${' active'}`}
                style={{
                  position: 'absolute',
                  left,
                  top,
                  width,
                  height,
                  boxSizing: 'border-box',
                  pointerEvents: 'none',
                }}
              >
                {showLabels && labelText && <span className="box-label">{labelText}</span>}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
