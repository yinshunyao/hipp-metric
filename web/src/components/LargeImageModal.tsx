import { useEffect, useRef, useState } from 'react'
import { Modal, Space, Button } from 'antd'
import { mediaUrl } from '../api/client'
import { SampleObject } from '../types'

export default function LargeImageModal({
  open,
  onClose,
  image,
  object,
  objects,
  onPrev,
  onNext,
}: {
  open: boolean
  onClose: () => void
  image: { url?: string; path?: string }
  object: SampleObject | null
  objects: SampleObject[]
  onPrev: () => void
  onNext: () => void
}) {
  const src = mediaUrl(image.path, image.url)
  const [scale, setScale] = useState(1)
  const [showBoxes, setShowBoxes] = useState(true)
  const [showLabels, setShowLabels] = useState(true)
  const wrapRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; sl: number; st: number } | null>(null)

  useEffect(() => {
    if (open) setScale(1)
  }, [open, object?.id])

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
  const left = Math.min(x1, x2)
  const top = Math.min(y1, y2)
  const width = Math.abs(x2 - x1)
  const height = Math.abs(y2 - y1)

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width="92vw"
      title={object ? object.review_name || object.pred_name : '大图'}
      styles={{ body: { padding: 0 } }}
    >
      <div style={{ padding: 8, borderBottom: '1px solid #eee' }}>
        <Space wrap>
          <Button onClick={onPrev}>上一卡</Button>
          <Button onClick={onNext}>下一卡</Button>
          <Button onClick={() => setScale((s) => Math.max(0.25, s - 0.25))}>缩小</Button>
          <span>{Math.round(scale * 100)}%</span>
          <Button onClick={() => setScale((s) => Math.min(4, s + 0.25))}>放大</Button>
          <Button onClick={() => setScale(1)}>重置</Button>
          <Button type={showBoxes ? 'default' : 'primary'} onClick={() => setShowBoxes((v) => !v)}>
            {showBoxes ? '隐藏框 (H)' : '显示框 (H)'}
          </Button>
          <Button type={showLabels ? 'default' : 'primary'} onClick={() => setShowLabels((v) => !v)}>
            {showLabels ? '隐藏标签 (L)' : '显示标签 (L)'}
          </Button>
          <span style={{ color: '#888' }}>
            {objects.findIndex((o) => o.id === object?.id) + 1}/{objects.length}
          </span>
        </Space>
      </div>
      <div
        ref={wrapRef}
        style={{
          height: '70vh',
          overflow: 'auto',
          background: '#111',
          cursor: scale > 1 ? 'grab' : 'default',
        }}
        onWheel={(e) => {
          e.preventDefault()
          setScale((s) => Math.min(4, Math.max(0.25, s + (e.deltaY > 0 ? -0.1 : 0.1))))
        }}
        onMouseDown={(e) => {
          if (scale <= 1 || !wrapRef.current) return
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            sl: wrapRef.current.scrollLeft,
            st: wrapRef.current.scrollTop,
          }
        }}
        onMouseMove={(e) => {
          if (!drag.current || !wrapRef.current) return
          wrapRef.current.scrollLeft = drag.current.sl - (e.clientX - drag.current.x)
          wrapRef.current.scrollTop = drag.current.st - (e.clientY - drag.current.y)
        }}
        onMouseUp={() => {
          drag.current = null
        }}
        onMouseLeave={() => {
          drag.current = null
        }}
      >
        <div
          style={{
            position: 'relative',
            display: 'inline-block',
            transform: `scale(${scale})`,
            transformOrigin: '0 0',
          }}
        >
          {src && <img src={src} alt="" style={{ display: 'block', maxWidth: '90vw' }} />}
          {object && src && showBoxes && (
            <div
              className={`box${' active'}`}
              style={{
                position: 'absolute',
                left,
                top,
                width,
                height,
                border: '2px solid #ffb020',
                boxSizing: 'border-box',
                pointerEvents: 'none',
              }}
            >
              {showLabels && label && <span className="box-label">{label}</span>}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
