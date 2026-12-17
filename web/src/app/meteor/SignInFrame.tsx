import type { ReactNode } from 'react'
import { useBranding } from '../../lib/branding'
import { Icon, TruncatedText } from '../../ui'
import { InstanceMark, PoweredBy } from '../InstanceBrand'
import { look } from '../../lib/meteorLook'
import { meteorStyle } from './Elements'
import * as words from './messages'
import dawn from './dawn.svg?inline'
import './signin.css'

export default function SignInFrame({ children }: { children: ReactNode }) {
  const theme = look.use(), branding = useBranding()
  return <div className="meteor-ui mt-signin" data-meteor-mode={theme.mode} style={meteorStyle(theme)}>
    {theme.sky && <img className="mt-signin-sky" src={dawn} alt="" />}
    <div className="mt-auth-card">
      <div className="mt-auth-name">
        {branding.logoVersion ? <InstanceMark size={32} /> :
          <span className="mt-auth-logo">{import.meta.env.VITE_METEOR_STABLE === '1' ? <img src="/pwa-192.png" alt="" width={43} height={43} /> : <Icon name="sparkles" size={25} />}</span>}
        <TruncatedText as="h1" text={branding.name || words.brand} />
      </div>
      <p className="mt-auth-line">{words.loginLine}</p>
      {children}
      <PoweredBy />
    </div>
  </div>
}
