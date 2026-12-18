## Decisions

The provider filters the signed-in user's existing keys and accessible groups. It keeps key IDs, names, restrictions and raw keys on its side. A calendar grant can receive only numeric USD limits for the selected key, their effective usage and optional reset times. No wallet, account profile or other groups are requested.

Store a small typed snapshot with its observation time alongside the existing private grant. Avoid a new subscription, polling and requests on page load. Replace only a matching current grant when an explicit check succeeds. Suppress unsupported or malformed limits. Never infer free use, an unlimited wallet, or a reset from a missing value. Older providers and clients continue to work.

The AI settings card gains compact progress rows with accessible amounts. No new navigation, shortcuts, task fields, or dependency. Keep this UI out of the initial bundle. The profile remains compact.

When multiple keys belong to the group, select an eligible key automatically. Prefer keys without network restrictions, then the most recently created key. Show the choice and keep an optional way to switch it before authorizing. No automatic changes of payer after consent. The consent page discloses read-only limit sharing for new grants. Previously issued grants do not acquire the additional disclosure retroactively.
