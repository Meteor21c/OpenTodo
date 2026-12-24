## Why

An image upload can lose its acknowledgement before the client learns the job ID. The same error currently describes an interrupted upload, a polling deadline and a provider timeout. A new submission could pay for the same job twice.

## What Changes

- Allow more time for image uploads and slow model calls. Continue fetching a pending result after a lost acknowledgement, network change or suspended tab, without resending the input.
- Use the operation identifier to find the original job with the existing account, route, encryption and connection controls. Make an unknown submission, a lost result and a provider timeout distinguishable.

## Capabilities

### Modified Capabilities

- `meteor-capture` — detached job recovery and accurate timeouts.

## Impact

Local change for capture, calendar and desktop web entry. No new provider, payment action, storage of images, deployment or modification to the gateway.
