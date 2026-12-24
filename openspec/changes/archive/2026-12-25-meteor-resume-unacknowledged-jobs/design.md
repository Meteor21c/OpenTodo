## Context

The client already supplies an operation ID. The server retains its mapping to a detached job scoped by account, connection and route. A lost POST response previously made the mapping unusable by the submitting client.

## Goals / Non-Goals

Recover by reading the original job without resending the prompt or images. Keep explicit stop and the existing retention window. Recovery across a server restart or the creation of a new paid request is outside this change.

## Decisions

- Use a distinct operation reference on the existing job lookup route. Check the active connection, owner, job type and encryption before returning a snapshot. Never select another account or connection by operation ID alone.
- Keep requests bounded. Use a longer upload allowance for images and distinguish a missing receipt from a known expired job. Allow a brief delay for a still-arriving submission.
- Preserve short polling calls and resume immediately on foreground or reconnect. Space out checks as a job runs longer to avoid continuous high-frequency mobile requests. Keep the faster interval during the initial receipt search. Keep pending work available across the old polling cutoff and avoid retries of the paid POST.
- Extend the detached model deadline only. The existing synchronous compatibility route has its own limits.

## Risks / Trade-offs

A missing receipt can also mean the request never arrived. Bound the read-only search, explicitly report uncertainty and avoid billing promises. Extra time for a pending job can hold a per-user slot longer, so retain explicit cancellation and bounded cleanup.
