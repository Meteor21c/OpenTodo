---
title: Verified Meteor model options
summary: Configure tested options for one model, billing group and Chat Completions endpoint.
audience: developer
section: Contributing
specs: []
screens: []
order: 14
---
# Verified Meteor model options

Capture and Calendar Agent use the current user's configured connection. Version 2 requests allow a smaller prompt and a bounded set of schedule summaries. Requests with no declared version keep the original response shape. No configuration change is required.

## Declare a verified route

The optional `OPENTODO_METEOR_VERIFIED_CAPABILITIES` environment variable is a JSON array read at server startup. An example for a hypothetical gateway follows.

```json
[
  {
    "endpoint": "https://gateway.example/v1/chat/completions",
    "groupId": 7,
    "model": "verified-model",
    "effort": ["low", "medium", "high"],
    "jsonObject": true,
    "quickTokens": 768
  }
]
```

Use the exact endpoint including its protocol path, numeric billing group ID and selected model identifier. The standalone owner integration uses group `0`. Keep each combination unique. The first exact match wins. This configuration cannot select a different provider, group, key or model. Do not include credentials or private query parameters. Invalid lists, unknown fields and lists exceeding 256 entries or 64 KiB disable the optional capabilities.

Verify the gateway's parameter mapping and the provider's usable output budget offline before adding an entry. Leave unverified fields out. The server never sends a paid discovery request or retries a rejected option on another route. Clear the entry and restart the server to restore model defaults.

- Quick capture requests `low`. Check requests `medium`. Planning uses `medium` or `high` for larger sets and multiple constraints. If the desired value is absent from `effort`, the server omits `reasoning_effort` and reports `default`.
- `jsonObject` enables Chat Completions JSON object mode. The application validates the result and allowed actions separately.
- `quickTokens` accepts 512 through 1,024 for short single-item requests. The standard caps are 3,000 for capture and 2,200 for Calendar Agent. Images, batch requests and capture refinements use 8,192. These numbers describe output limits. Actual usage depends on the provider.

## Verify with local fixtures

Run `go test ./internal/httpapi -run TestMeteorR33 -v -count=1`. The tests use a local mock provider to inspect final request bodies and verify filtering, routing, deduplication and recovery. They do not measure production latency, cost or recognition accuracy.

Successful version 2 responses include a `diagnostics` object when the model ran. `queueMs` measures time from admission to starting work. `attempts` records serialized request bytes, elapsed milliseconds, image and repair flags and available usage counts. The buffered transport leaves `firstTokenMs` null. `validationMs` measures local validation and `elapsedMs` covers service execution. None of these fields contain prompts, attachments, locations, credentials or job handles. Model failures log a category and aggregate request metadata only. No analytics are sent.

The client uses one random operation ID per submission. Replays of the same user, connection, operation type and ID share the in-memory job. A compact receipt lasts ten minutes after completion, even if the per-user result cache evicts the result. Expired results return `job_expired`. A process restart discards receipts. This provides no cross-process deduplication. Never blindly resubmit an operation after losing its result.

## Inspect client wait time in development

After a local capture or calendar request completes, inspect the latest `ot:meteor-job` mark in the browser console.

```js
performance.getEntriesByName('ot:meteor-job', 'mark').at(-1)?.detail
```

Each mark covers one submission or one resumed polling session. `elapsedMs` runs from entering the job client to receiving a result or ending with an error. It includes waits between polls and reconnects. It excludes input preparation, UI rendering and time spent answering a follow-up. `requests` groups the initial POST, individual polls and any synchronous compatibility POST by start offset and round-trip time. The POST includes response handling, so it cannot isolate upload time. `ok` reports whether that HTTP request resolved. A successful HTTP response may still carry a failed job. `service` includes only validated numeric counters and the image and repair flags from up to two model attempts. Missing timings remain null. Server and browser intervals can overlap.

Only the latest mark stays on the page. It holds at most 128 requests, retaining the first and most recent ones. `requestCount` counts them all. A `PerformanceObserver` can watch concurrent completions during a local test. No mark includes URLs, job or operation IDs, error messages, account details, task data or model text. Nothing is persisted or transmitted. Production builds skip this instrumentation.
