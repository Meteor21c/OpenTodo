import { useMemo, useState } from 'react'
import { requestMeteorOnboarding } from '../../lib/meteorRequest'
import { Button, Dialog, Icon, PageBody, PageHeader } from '../../ui'
import { navigate } from '../router'
import { helpCopy, METEOR_HELP_TOPICS, resolveMeteorTopic, searchMeteorHelp, type MeteorHelpTopic } from './helpContent'
import { onboardingCopy } from './onboardingCopy'
import { current } from './release'

function TopicBody({ topic, onSelect }: { topic: MeteorHelpTopic; onSelect: (slug: string) => void }) {
  const related = (topic.related ?? [])
    .map((slug) => METEOR_HELP_TOPICS.find((t) => t.slug === slug))
    .filter((item): item is MeteorHelpTopic => !!item)

  return (
    <div className="space-y-5 text-body text-default" data-meteor-help-topic={topic.slug}>
      <p className="text-muted">{topic.summary}</p>
      {topic.sections.map((section) => (
        <section key={section.heading} className="space-y-2">
          <h3 className="text-body font-semibold text-strong">{section.heading}</h3>
          <ul className="list-disc space-y-1.5 ps-5 text-default">
            {section.items.map((line) => <li key={line}>{line}</li>)}
          </ul>
        </section>
      ))}
      {related.length > 0 && (
        <section className="border-t border-default pt-4">
          <h3 className="mb-2 text-meta font-semibold text-muted">{helpCopy.related}</h3>
          <div className="flex flex-wrap gap-2">
            {related.map((item) => (
              <Button key={item.slug} variant="secondary" size="sm" onClick={() => onSelect(item.slug)}>
                {item.title}
              </Button>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

export function MeteorHelpPanel({ screen, trigger, onClose }: { screen: string; trigger: HTMLElement | null; onClose: () => void }) {
  const [slug, setSlug] = useState<string>(() => resolveMeteorTopic(screen).slug)
  const topic = resolveMeteorTopic(slug)

  return (
    <Dialog placement="side" size="lg" title={topic.title} label={helpCopy.panelLabel(topic.title)} onClose={onClose} trigger={trigger}
      className="pb-[max(1.5rem,var(--safe-bottom))]" data-help-panel actions={
        <>
          <Button variant="ghost" size="sm" icon="sparkles" className="touch-target px-2 text-meta" data-testid="meteor-help-panel-replay"
            onClick={() => { onClose(); requestMeteorOnboarding() }}>
            {onboardingCopy.replayShortBtn}
          </Button>
          <Button variant="ghost" size="sm" className="touch-target mx-1 px-2 text-meta" onClick={() => { onClose(); navigate({ view: 'help', page: topic.slug }) }}>
            {helpCopy.openFull}
          </Button>
        </>
      }>
      <TopicBody topic={topic} onSelect={setSlug} />
    </Dialog>
  )
}

export function MeteorHelpView({ page: slug, q }: { page?: string; q?: string }) {
  const [query, setQuery] = useState(q ?? '')
  const active = slug ? resolveMeteorTopic(slug) : null
  const results = useMemo(() => searchMeteorHelp(query), [query])
  const groups = useMemo(() => {
    const map = new Map<string, MeteorHelpTopic[]>()
    for (const item of results) {
      const list = map.get(item.group) ?? []
      list.push(item)
      map.set(item.group, list)
    }
    return [...map.entries()]
  }, [results])

  const open = (next: string) => { setQuery(''); navigate({ view: 'help', page: next }) }
  const back = { label: helpCopy.backToHelp, href: '/help', onClick: () => { setQuery(''); navigate({ view: 'help' }) } }
  const meta = helpCopy.versionLine(current.version)

  return (
    <PageBody width="list" data-help-scroll data-help-view>
      {active
        ? <PageHeader title={active.title} meta={meta} back={back} />
        : <PageHeader title={helpCopy.pageTitle} meta={meta} />}
      <div role="search" className="relative max-w-xl">
        <label className="sr-only" htmlFor="meteor-help-search">{helpCopy.searchLabel}</label>
        <input id="meteor-help-search" type="search" className="ui-input w-full" placeholder={helpCopy.searchPlaceholder}
          value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {query.trim() ? (
        <section aria-label={helpCopy.searchLabel} className="mt-4 space-y-2">
          {results.length === 0 ? (
            <p className="text-body text-muted">{helpCopy.noMatches}</p>
          ) : (
            <ul className="space-y-1.5">
              {results.map((item) => (
                <li key={item.slug}>
                  <button type="button" onClick={() => open(item.slug)}
                    className="block w-full rounded-card border border-default p-3 text-start hover:border-accent hover:bg-sunken dark:hover:bg-raised">
                    <span className="block font-medium text-strong">{item.title}</span>
                    <span className="mt-0.5 block text-meta text-muted">{item.summary}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : active ? (
        <article className="mt-4 max-w-[68ch]">
          <TopicBody topic={active} onSelect={open} />
        </article>
      ) : (
        <div className="mt-6 space-y-6">
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-default bg-sunken/50 p-4" data-testid="meteor-help-onboarding-banner">
            <div className="min-w-0 space-y-0.5">
              <h2 className="flex items-center gap-1.5 text-body font-semibold text-strong">
                <Icon name="sparkles" size="sm" />
                <span>{onboardingCopy.helpBannerTitle}</span>
              </h2>
              <p className="text-meta text-muted">{onboardingCopy.helpBannerDesc}</p>
            </div>
            <Button variant="primary" size="sm" icon="sparkles" data-testid="meteor-help-replay-btn" onClick={() => requestMeteorOnboarding()}>
              {onboardingCopy.replayBtn}
            </Button>
          </section>
          {groups.map(([group, items]) => (
            <section key={group} aria-labelledby={`meteor-help-grp-${group}`}>
              <h2 id={`meteor-help-grp-${group}`} className="mb-2 text-hint font-semibold text-muted">{group}</h2>
              <ul className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
                {items.map((item) => (
                  <li key={item.slug}>
                    <button type="button" onClick={() => open(item.slug)}
                      className="flex h-full w-full items-start gap-3 rounded-card border border-default p-3 text-start hover:border-accent hover:bg-sunken dark:hover:bg-raised">
                      <span className="mt-0.5 text-muted"><Icon name="book-open" size="sm" /></span>
                      <span className="min-w-0">
                        <span className="block font-medium text-strong">{item.title}</span>
                        <span className="mt-0.5 block text-meta text-muted">{item.summary}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </PageBody>
  )
}
