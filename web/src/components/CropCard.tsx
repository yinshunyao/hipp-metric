import { useEffect, useRef } from 'react'
import { Button, Select, Space } from 'antd'
import { mediaUrl } from '../api/client'
import { SampleObject } from '../types'

function drawCrop(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  o: SampleObject,
) {
  const x1 = Number(o.review_x1 ?? o.x1 ?? 0)
  const y1 = Number(o.review_y1 ?? o.y1 ?? 0)
  const x2 = Number(o.review_x2 ?? o.x2 ?? img.naturalWidth)
  const y2 = Number(o.review_y2 ?? o.y2 ?? img.naturalHeight)
  const sx = Math.max(0, Math.min(x1, x2))
  const sy = Math.max(0, Math.min(y1, y2))
  const sw = Math.max(1, Math.abs(x2 - x1) || img.naturalWidth)
  const sh = Math.max(1, Math.abs(y2 - y1) || img.naturalHeight)
  const maxW = 160
  const maxH = 120
  const scale = Math.min(maxW / sw, maxH / sh, 1)
  canvas.width = Math.max(1, Math.round(sw * scale))
  canvas.height = Math.max(1, Math.round(sh * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
}

export default function CropCard({
  object: o,
  image,
  labels,
  active,
  onSelect,
  onChangeName,
  onConfirm,
  onDelete,
  onOpenLarge,
}: {
  object: SampleObject
  image: { url?: string; path?: string }
  labels: string[]
  active: boolean
  onSelect: () => void
  onChangeName: (name: string) => void
  onConfirm: () => void
  onDelete?: () => void
  onOpenLarge: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const src = mediaUrl(image.path, image.url)

  useEffect(() => {
    if (!src || !canvasRef.current) return
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      if (canvasRef.current) drawCrop(canvasRef.current, img, o)
    }
    img.src = src
  }, [src, o])

  const name = o.review_name || o.pred_name || undefined
  const options = Array.from(
    new Set([...(labels || []), name].filter(Boolean) as string[]),
  ).map((l) => ({ value: l, label: l }))

  return (
    <div className={`crop-card${active ? ' active' : ''}`} onClick={onSelect}>
      <div
        className="crop-thumb"
        onClick={(e) => {
          e.stopPropagation()
          onOpenLarge()
        }}
      >
        <canvas ref={canvasRef} />
      </div>
      <div className="crop-meta" onClick={(e) => e.stopPropagation()}>
        <Select
          size="small"
          showSearch
          style={{ width: '100%' }}
          value={name}
          options={options}
          onChange={onChangeName}
        />
        <Space size={4} wrap>
          <Button size="small" type="primary" onClick={onConfirm}>
            确认
          </Button>
          {onDelete && (
            <Button size="small" danger onClick={onDelete}>
              删除
            </Button>
          )}
        </Space>
      </div>
    </div>
  )
}
