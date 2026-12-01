import { Button, Popover, Segmented, Slider, Typography } from 'antd'
import {
  BOX_WEIGHT_LABEL,
  BRIGHTNESS_RANGE,
  BoxWeight,
  CONTRAST_RANGE,
  ViewPrefs,
} from '../hooks/useViewPrefs'

const WEIGHT_OPTIONS = (['thin', 'medium', 'thick'] as BoxWeight[]).map((k) => ({
  value: k,
  label: BOX_WEIGHT_LABEL[k],
}))

/**
 * 审核画面调节：框线粗细（细/中/粗）+ 图片亮度/对比度。
 * 放在 Popover 里，避免顶栏再堆一排控件。
 */
export default function ViewPrefsButton({
  prefs,
  onChange,
  onReset,
}: {
  prefs: ViewPrefs
  onChange: (next: Partial<ViewPrefs>) => void
  onReset: () => void
}) {
  const content = (
    <div style={{ width: 228 }}>
      <Typography.Text type="secondary">框线粗细</Typography.Text>
      <Segmented
        block
        size="small"
        style={{ margin: '4px 0 12px' }}
        value={prefs.boxWeight}
        options={WEIGHT_OPTIONS}
        onChange={(v) => onChange({ boxWeight: v as BoxWeight })}
      />
      <Typography.Text type="secondary">亮度 {prefs.brightness}%</Typography.Text>
      <Slider
        min={BRIGHTNESS_RANGE.min}
        max={BRIGHTNESS_RANGE.max}
        step={5}
        value={prefs.brightness}
        onChange={(v) => onChange({ brightness: Number(v) })}
        style={{ margin: '4px 0 8px' }}
      />
      <Typography.Text type="secondary">对比度 {prefs.contrast}%</Typography.Text>
      <Slider
        min={CONTRAST_RANGE.min}
        max={CONTRAST_RANGE.max}
        step={5}
        value={prefs.contrast}
        onChange={(v) => onChange({ contrast: Number(v) })}
        style={{ margin: '4px 0 8px' }}
      />
      <Button size="small" block onClick={onReset}>
        复位（中 · 100% · 100%）
      </Button>
    </div>
  )

  return (
    <Popover content={content} title="画面调节" trigger="click" placement="bottomLeft">
      <Button>画面</Button>
    </Popover>
  )
}
