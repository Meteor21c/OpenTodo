// Pure-Chinese boot splash strings and native status-bar hex helper for Meteor (R29).
import './bootSplash.css'

export const bootCopy = {
  aria: '正在加载流星日程',
  brand: '流星日程',
  subtitle: '正在同步与加载日程…',
} as const

export function meteorSystemBarHex(skyActive: boolean, dark: boolean): string {
  if (skyActive) return dark ? '#172755' : '#81bafa' // token-lint-allow
  return dark ? '#10141d' : '#f3f7ff' // token-lint-allow
}
