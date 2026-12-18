import { formatInstant } from '../../lib/dates'

const labels = {
  heading: '密钥消费限额', updated: '更新于', used: '已用', left: '剩余',
  shared: '包含这把密钥在所有应用中的消费，账户余额另计。',
  uncapped: '这把密钥未设单独的消费上限，费用按账号规则结算。',
}
const periods = { total: '累计上限', '5h': '5 小时上限', '1d': '每日上限', '7d': '7 天上限' }
type Limit = { period: keyof typeof periods; limit: number; used: number; resetAt?: string }
export type Spending = { checkedAt: string; limits: Limit[] }

const dollars = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 8 })
const money = (value: number) => '$' + dollars.format(value)

function percentage(row: Limit) {
  const n = row.used / row.limit * 100
  if (n > 0 && n < 0.01) return '<0.01%'
  if (n < 100 && n > 99.99) return '>99.99%'
  return +n.toFixed(2) + '%'
}

function reset(row: Limit) {
  if (row.period === 'total') return '不自动重置'
  if (!row.resetAt) return '本期尚未开始'
  const ms = Date.parse(row.resetAt)
  return ms > Date.now() ? formatInstant(ms, 'datetime') + ' 重置' : '本期已结束，请刷新'
}

export default function ConnectionSpending({ spending }: { spending: Spending }) {
  return <section className="mt-spending" aria-label={labels.heading}>
    <div className="mt-spending-line">
      <strong>{labels.heading}</strong>
      <span>{labels.updated} {formatInstant(Date.parse(spending.checkedAt), 'datetime')}</span>
    </div>
    {spending.limits.map(row => <div key={row.period} className="mt-spending-meter">
      <div className="mt-spending-line">
        <span>{periods[row.period]} {money(row.limit)}</span>
        <strong>{labels.used} {percentage(row)}</strong>
      </div>
      <progress aria-label={periods[row.period]} max={row.limit} value={Math.min(row.used, row.limit)} />
      <div className="mt-spending-line">
        <span>{labels.used} {money(row.used)} · {labels.left} {money(Math.max(0, row.limit - row.used))}</span>
        <span>{reset(row)}</span>
      </div>
    </div>)}
    <p>{spending.limits.length ? labels.shared : labels.uncapped}</p>
  </section>
}
