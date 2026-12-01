import { useEffect, useMemo, useState } from 'react'
import { Button, Input, Select, Space, Tag } from 'antd'
import { mediaUrl } from '../api/client'
import { confValue } from '../sampleDisplay'
import { SampleObject, SOURCE_LABEL } from '../types'

const SOURCE_COLOR: Record<string, string> = {
  model: 'green',
  pre_anno: 'blue',
  box_copy: 'purple',
  manual: 'orange',
  unknown: 'default',
  '': 'default',
}

const MAX_W = 160
const MAX_H = 120

/** 审核动作：判定这个框相对模型预测做了什么 */
export type ReviewAction = 'added' | 'class' | 'box' | 'class_box' | 'unchanged'

export const ACTION_TAG: Record<ReviewAction, { text: string; color: string }> = {
  added: { text: '新增', color: 'purple' },
  class: { text: '改类', color: 'orange' },
  box: { text: '改框', color: 'gold' },
  class_box: { text: '改类+改框', color: 'volcano' },
  unchanged: { text: '未改', color: 'default' },
}

function boxMoved(o: SampleObject): boolean {
  const pairs: [keyof SampleObject, keyof SampleObject][] = [
    ['x1', 'review_x1'],
    ['y1', 'review_y1'],
    ['x2', 'review_x2'],
    ['y2', 'review_y2'],
  ]
  for (const [pk, rk] of pairs) {
    const a = Number(o[pk])
    const b = Number(o[rk])
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false
    if (Math.abs(a - b) > 0.5) return true
  }
  return false
}

export function reviewActionOf(o: SampleObject): ReviewAction {
  const clsChanged =
    !!o.pred_name && !!o.review_name && o.review_name !== o.pred_name
  const moved = boxMoved(o)
  if (!o.pred_name) return 'added'
  if (clsChanged && moved) return 'class_box'
  if (clsChanged) return 'class'
  if (moved) return 'box'
  return 'unchanged'
}

function cropBox(o: SampleObject, nw: number, nh: number) {
  const x1 = Number(o.review_x1 ?? o.x1 ?? 0)
  const y1 = Number(o.review_y1 ?? o.y1 ?? 0)
  const x2 = Number(o.review_x2 ?? o.x2 ?? nw)
  const y2 = Number(o.review_y2 ?? o.y2 ?? nh)
  const sx = Math.max(0, Math.min(x1, x2))
  const sy = Math.max(0, Math.min(y1, y2))
  const sw = Math.max(1, Math.min(nw - sx, Math.abs(x2 - x1) || nw))
  const sh = Math.max(1, Math.min(nh - sy, Math.abs(y2 - y1) || nh))
  return { sx, sy, sw, sh }
}

export default function CropCard({
  object: o,
  image,
  labels,
  active,
  imageFilter,
  deleted = false,
  statusTag,
  showConf = false,
  onSelect,
  onChangeName,
  onConfirm,
  onDelete,
  onRestore,
  onOpenLarge,
}: {
  object: SampleObject
  image: { url?: string; path?: string }
  labels: string[]
  active: boolean
  /** 图片 CSS filter（亮度/对比度），与审核画布的画面调节一致 */
  imageFilter?: string
  /** 删除留痕卡：与普通卡同结构，仅边框灰色实线、状态显示「删除」 */
  deleted?: boolean
  /** 覆盖状态标签（默认按审核动作推导） */
  statusTag?: { text: string; color: string }
  /** 显示检测/分类置信度（阈值显示），默认关闭 */
  showConf?: boolean
  onSelect?: () => void
  onChangeName: (name: string) => void
  onConfirm?: () => void
  onDelete?: () => void
  onRestore?: () => void
  onOpenLarge: () => void
}) {
  const src = mediaUrl(image.path, image.url)
  const [natural, setNatural] = useState({ w: 0, h: 0 })
  const [nameOpen, setNameOpen] = useState(false)

  useEffect(() => {
    if (!src) {
      setNatural({ w: 0, h: 0 })
      return
    }
    let cancelled = false
    const img = new Image()
    img.onload = () => {
      if (cancelled) return
      setNatural({
        w: img.naturalWidth || 0,
        h: img.naturalHeight || 0,
      })
    }
    img.onerror = () => {
      if (!cancelled) setNatural({ w: 0, h: 0 })
    }
    // 勿设 crossOrigin：仅展示用 <img>，避免 OSS 无 CORS 时整卡空白
    img.src = src
    return () => {
      cancelled = true
    }
  }, [src])

  const thumb = useMemo(() => {
    if (!natural.w || !natural.h) return null
    const { sx, sy, sw, sh } = cropBox(o, natural.w, natural.h)
    const scale = Math.min(MAX_W / sw, MAX_H / sh, 1)
    return {
      boxW: Math.max(1, Math.round(sw * scale)),
      boxH: Math.max(1, Math.round(sh * scale)),
      imgW: natural.w * scale,
      imgH: natural.h * scale,
      left: -sx * scale,
      top: -sy * scale,
    }
  }, [natural, o])

  const name = o.review_name || o.pred_name || undefined
  const options = Array.from(
    new Set([...(labels || []), name].filter(Boolean) as string[]),
  ).map((l) => ({ value: l, label: l }))

  return (
    <div
      className={`crop-card${active ? ' active' : ''}${deleted ? ' deleted' : ''}`}
      onClick={onSelect}
    >
      <div
        className="crop-thumb"
        onClick={(e) => {
          e.stopPropagation()
          onOpenLarge()
        }}
      >
        {src && thumb ? (
          <div
            className="crop-thumb-clip"
            style={{ width: thumb.boxW, height: thumb.boxH }}
          >
            <img
              src={src}
              alt=""
              draggable={false}
              style={{
                width: thumb.imgW,
                height: thumb.imgH,
                left: thumb.left,
                top: thumb.top,
                filter: imageFilter || undefined,
              }}
            />
          </div>
        ) : null}
      </div>
      <div className="crop-meta" onClick={(e) => e.stopPropagation()}>
        {o.id !== 'whole' && (
          <Space size={4} wrap style={{ marginBottom: 4 }}>
            {deleted ? <Tag color="red">删除</Tag> : null}
            <Tag color={SOURCE_COLOR[o.source || 'unknown']}>
              来源：{SOURCE_LABEL[o.source || 'unknown'] || '未记录'}
            </Tag>
            {deleted ? null : (
              <Tag color={(statusTag ?? ACTION_TAG[reviewActionOf(o)]).color}>
                {(statusTag ?? ACTION_TAG[reviewActionOf(o)]).text}
              </Tag>
            )}
            {showConf && confValue(o.det_conf) ? (
              <Tag color="geekblue">检测 {confValue(o.det_conf)}</Tag>
            ) : null}
            {showConf && confValue(o.cls_conf) ? (
              <Tag color="cyan">分类 {confValue(o.cls_conf)}</Tag>
            ) : null}
          </Space>
        )}
        <Select
          size="small"
          showSearch
          style={{ width: '100%' }}
          value={name}
          options={options}
          open={nameOpen}
          onOpenChange={setNameOpen}
          onChange={onChangeName}
          dropdownRender={(menu) => (
            <>
              {menu}
              <div style={{ padding: 6 }} onMouseDown={(e) => e.stopPropagation()}>
                <Input
                  size="small"
                  placeholder="输入类名，回车确认"
                  onPressEnter={(e) => {
                    const v = (e.target as HTMLInputElement).value.trim()
                    if (!v) return
                    onChangeName(v)
                    setNameOpen(false)
                  }}
                />
              </div>
            </>
          )}
        />
        <Space size={4} wrap>
          {deleted ? (
            onRestore && (
              <Button size="small" type="primary" onClick={onRestore}>
                恢复
              </Button>
            )
          ) : (
            <>
              {onConfirm && (
                <Button size="small" type="primary" onClick={onConfirm}>
                  确认
                </Button>
              )}
              {onDelete && (
                <Button size="small" danger onClick={onDelete}>
                  删除
                </Button>
              )}
            </>
          )}
        </Space>
      </div>
    </div>
  )
}
