// Shared, closed vocabulary. Neither an unknown title nor a substring of it
// ever becomes a suggested preference or a query sent to a model.
const activities: [string, RegExp][] = [
  ['备课', /备课|准备课件|准备教案/],
  ['会议', /会议(?!纪要|记录|室)|开会|例会|组会|周会|晨会|班会/],
  ['上课', /上课|授课|听课/],
  ['运动', /运动(?!会)|跑步|晨跑|夜跑|游泳|健身|锻炼/],
  ['自习', /自习/],
  ['阅读', /阅读|读书/],
  ['复习', /复习/],
  ['写作', /写作|写论文|撰写论文/],
]

export function learningActivity(title: string): string {
  const matches = activities.filter(([, re]) => re.test(title))
  return matches.length === 1 ? matches[0][0] : ''
}
