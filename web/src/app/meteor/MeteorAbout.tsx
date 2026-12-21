import { Badge, Button, LinkButton, Notice, SettingRow, SettingsSection } from '../../ui'
import { openFeedback } from '../../lib/feedbackRequest'
import { useServerVersion } from '../../lib/serverVersion'
import { shell, shellOutdated, type OpenTodoShell } from '../../lib/shell'
import { AppCodeRow } from '../AppCodeRow'
import { navigate } from '../router'
import { current } from './release'

const WORKSHOP_URL = 'https://meteor21c.fun/todo/'
const RELEASES_URL = 'https://github.com/Meteor21c/OpenTodo/releases'

const aboutCopy = {
  title: '关于流星日程',
  subtitle: (version: string, date: string) => `当前正式版 ${version} · ${date}`,
  notesTitle: '本版更新内容',
  notesMeta: (version: string, build: string, date: string) => `版本 ${version}（${build}）· ${date}`,
  helpAction: '打开使用帮助',
  workshop: '造物工坊下载页',
  releases: '查看发行版与源码',
  feedback: '反馈问题',
  outdated: '当前客户端版本低于服务端要求，请更新流星日程以保持所有功能正常。',
  license: '基于开源日程引擎定制（AGPL-3.0 协议），无遥测、无广告追踪。',
  platformLabel: (p: OpenTodoShell['platform']) => (
    p === 'ios' ? '流星日程（苹果手机 / 平板）' : p === 'android' ? '流星日程（安卓版）' : '流星日程桌面客户端'
  ),
} as const

export default function MeteorAbout() {
  const version = useServerVersion()
  const s = shell()
  const app = s ? { platform: s.platform, version: s.app, outdated: shellOutdated(), server: window.location.origin } : null

  return (
    <>
      <SettingsSection title={aboutCopy.title} description={aboutCopy.subtitle(current.version, current.date)}>
        {app && (
          <>
            <SettingRow id="about-shell" label={aboutCopy.platformLabel(app.platform)}
              description={<span className="break-all" data-about-shell-server>{app.server}</span>}
              status={<Badge hue="slate">{app.version}</Badge>} />
            {app.outdated && <Notice tone="warning">{aboutCopy.outdated}</Notice>}
          </>
        )}
        <AppCodeRow serverVersion={version} />
        <div className="flex flex-wrap gap-2 py-3.5" data-about-links>
          <Button size="sm" onClick={() => navigate({ view: 'help' })} data-about-help>{aboutCopy.helpAction}</Button>
          <LinkButton href={WORKSHOP_URL} external size="sm" className="gap-1.5 whitespace-nowrap" data-about-link="workshop">{aboutCopy.workshop}</LinkButton>
          <LinkButton href={RELEASES_URL} external size="sm" className="gap-1.5 whitespace-nowrap" data-about-link="source">{aboutCopy.releases}</LinkButton>
          <Button size="sm" onClick={openFeedback} data-about-feedback>{aboutCopy.feedback}</Button>
        </div>
        <p className="pt-1 text-meta text-muted">{aboutCopy.license}</p>
      </SettingsSection>
      <SettingsSection title={aboutCopy.notesTitle} description={aboutCopy.notesMeta(current.version, current.build, current.date)} id="about-whats-new" testId="whats-new">
        <ul className="list-disc space-y-1.5 ps-5 pt-2 text-body text-default">
          {current.notes.map((line) => <li key={line}>{line}</li>)}
        </ul>
      </SettingsSection>
    </>
  )
}
