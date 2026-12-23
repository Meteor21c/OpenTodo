import { describe, expect, it } from 'vitest'
import {
  alignDueToStartWeek,
  buildCanonicalRecurrence,
  endDateForWeeks,
  extractLocalChineseRecurrence,
  formatRecurrenceChinese,
  rewriteRecurrenceEnd,
  rewriteRecurrenceInterval,
  toStructuredRecurrence,
} from './meteorRecurrence'

describe('meteorRecurrence', () => {
  it('formats canonical recurrence rules in pure Chinese', () => {
    expect(formatRecurrenceChinese(null)).toBe('不重复')
    expect(formatRecurrenceChinese('every day')).toBe('每天')
    expect(formatRecurrenceChinese('every weekday')).toBe('每个工作日')
    expect(formatRecurrenceChinese('every monday, wednesday')).toBe('每周一、三')
    expect(formatRecurrenceChinese('every 2 weeks on tuesday until 2027-01-15')).toBe('每两周（隔周）周二 · 至 2027-01-15')
    expect(formatRecurrenceChinese('every week for 8 times')).toBe('每周 · 共 8 次')
  })

  it('roundtrips structured Chinese recurrence rules with end bounds', () => {
    const canon = buildCanonicalRecurrence(
      { frequency: 'biweekly', weekdays: [1, 3], endMode: 'until', until: '2026-11-01', count: 8 },
      '2026-09-07',
    )
    expect(canon).toBe('every 2 weeks on monday, wednesday until 2026-11-01')
    const back = toStructuredRecurrence(canon, '2026-09-07')
    expect(back).toMatchObject({
      frequency: 'biweekly',
      weekdays: [1, 3],
      endMode: 'until',
      until: '2026-11-01',
    })
  })

  it('aligns odd/even week courses and calculates shared N-week end dates', () => {
    const startMonday = '2026-09-07'
    expect(endDateForWeeks(startMonday, 8)).toBe('2026-11-01')
    expect(alignDueToStartWeek('2026-09-16T14:00', startMonday, 'odd')).toBe('2026-09-09T14:00')
    expect(alignDueToStartWeek('2026-09-09T14:00', startMonday, 'even')).toBe('2026-09-16T14:00')
    expect(rewriteRecurrenceEnd('every 2 weeks on wednesday', { mode: 'until', until: '2026-11-01' })).toBe(
      'every 2 weeks on wednesday until 2026-11-01',
    )
    expect(rewriteRecurrenceInterval('every wednesday until 2026-11-01', 2, '2026-09-09')).toBe(
      'every 2 weeks on wednesday until 2026-11-01',
    )
  })

  it('extracts offline Chinese recurrence phrases including odd/even weeks and week spans', () => {
    const oddCourse = extractLocalChineseRecurrence('单周周三下午2点物理实验，只启用8周', '2026-09-07', '2026-09-09')
    expect(oddCourse).toMatchObject({
      recurrence: 'every 2 weeks on wednesday until 2026-11-01',
      weekParity: 'odd',
    })
    const daily = extractLocalChineseRecurrence('每天晚上8点背单词', '2026-09-07')
    expect(daily?.recurrence).toBe('every day')
  })
})
