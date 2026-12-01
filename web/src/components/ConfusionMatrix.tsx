import { Table, Typography } from 'antd'
import type { CSSProperties } from 'react'
import { MetricReport } from '../types'

type Conf = NonNullable<MetricReport['confusion']>

type ConfRow = {
  key: string
  gt: string
  cells: number[]
  miss: number | null
  total: number
}

/** 分类混淆矩阵：行=真值类，列=预测类；对角线正确、非对角错类。 */
export default function ConfusionMatrix({ conf }: { conf?: Conf }) {
  const labels = conf?.labels || []
  const rows: ConfRow[] = labels.map((name, i) => ({
    key: `gt-${name}`,
    gt: name,
    cells: conf?.matrix?.[i] || [],
    miss: conf?.miss?.[i] ?? 0,
    total: (conf?.matrix?.[i] || []).reduce((a, b) => a + b, 0) + (conf?.miss?.[i] ?? 0),
  }))
  if (conf) {
    rows.push({
      key: 'gt-none',
      gt: '无真值（误检）',
      cells: conf.extra || [],
      miss: null,
      total: (conf.extra || []).reduce((a, b) => a + b, 0),
    })
  }

  const columns = [
    {
      title: '真值类 \\ 预测类',
      dataIndex: 'gt',
      width: 180,
      fixed: 'left' as const,
    },
    ...labels.map((name, j) => ({
      title: name,
      key: `pred-${name}`,
      width: 96,
      align: 'center' as const,
      render: (_: unknown, row: ConfRow) => {
        const n = row.cells?.[j] ?? 0
        const diag = row.key === `gt-${name}`
        const cellStyle: CSSProperties = !n
          ? { color: '#bbb' }
          : diag
            ? { background: '#e8f7ee', color: '#1a7f37', fontWeight: 600 }
            : { background: '#fff4e6', color: '#b35309', fontWeight: 600 }
        return <span style={cellStyle}>{n || ''}</span>
      },
    })),
    {
      title: '未检出',
      key: 'miss',
      width: 96,
      align: 'center' as const,
      render: (_: unknown, row: ConfRow) =>
        row.miss == null ? '—' : row.miss || <span style={{ color: '#bbb' }} />,
    },
    { title: '合计', dataIndex: 'total', width: 90, align: 'right' as const },
  ]

  return (
    <div className="metric-classes">
      <Typography.Title level={5} style={{ marginTop: 0 }}>
        分类混淆矩阵
      </Typography.Title>
      <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
        行=人工真值类，列=模型预测类；绿色对角线为分类正确，橙色为错类（可定位
        A→B 的具体混淆）；行末「未检出」= 模型没报出、由人工补的框（含采纳预标注）；
        末行「无真值（误检）」= 模型报出但人工判为无目标。只统计框匹配成功（IoU
        达标且未判不合格）的对象
        {conf ? `，共 ${conf.pairs} 对，其中错类 ${conf.mismatched} 对` : ''}
        {conf && conf.loc_fail_total > 0
          ? `；另有 ${conf.loc_fail_total} 对框匹配失败（定位偏差或人工判不合格），不计入矩阵`
          : ''}
        。
      </Typography.Paragraph>
      <Table<ConfRow>
        rowKey="key"
        size="small"
        bordered
        dataSource={rows}
        pagination={false}
        scroll={{ x: 'max-content' }}
        columns={columns}
      />
    </div>
  )
}
