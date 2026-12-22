## 1. Full-Bleed Mobile Top Edge

- [x] 1.1 Anchor `.mt-backdrop` at `inset: 0 0 auto` with zero `padding-top`, update `.mt-hub` mobile backdrop height to `calc(var(--safe-top) + 245px)`, and move the upward `--mt-sky1` overscroll guard to `.mt-mast:has(.mt-land)::before`.
- [x] 1.2 Make `body[data-meteor-mode] [data-status-bar-backdrop]` transparent at rest and fade in frosted glass only when `data-meteor-home` scrolls past `18 px` (`Shell.tsx` + `meteor.css`), add `apple-mobile-web-app-status-bar-style` `black-translucent` in `vite.config.ts`, and verify on `390×844` (`--safe-top: 59px`) light/dark Playwright renders.
