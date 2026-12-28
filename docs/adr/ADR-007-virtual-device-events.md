# ADR-007: Let outside systems update virtual devices

**Status:** proposed 2026-12-28

## Context

Some useful state never reaches SmartThings: devices with no SmartThings integration that Home
Assistant can already read. A SmartThings virtual device can hold that state, so routines and
rules can use it, but something has to send it the events.

## Decision

- `POST /api/virtual-devices/{deviceId}/events` takes up to 20 attribute values and sends them as
  one `POST /v1/virtualdevices/{id}/events` through `InstallDO.stFetch()`.
- **Virtual devices only.** The SmartThings path doesn't accept other devices, so a caller can't
  fake the state of a real sensor.
- **The usual access rules apply:** Cloudflare Access, a personal token for service callers, and
  the editor role.
- **Nothing about a particular device lives here.** The caller names the device, capability and
  attributes. Those are personal, and this repo is public.
- **Calls are metered as `bridge`**, which the daily breaker pauses. A looping caller loses its
  updates instead of spending the month's quota.
- Devices, profiles and custom capabilities are created with the SmartThings CLI, not by Sebastian.

## Consequences

- An update refused or paused is not queued. The caller decides whether to retry.
- **Unverified:** which OAuth scope SmartThings needs for this call. The endpoint isn't in the
  public OpenAPI spec. If the current scopes aren't enough, SmartThings' answer comes back as
  `smartthings_rejected`, and adding `w:devices:*` means re-authorizing the app.
