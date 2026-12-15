# Changelog

These are selected changes merged into `main`, in UTC. Dates are merge dates. V2 and V2.1 are the names used in the original pull requests. The frontend package version and the Anime sync validation tags do not identify product releases.

## Unreleased

- Introduce a project overview, screenshots, local development instructions and a guide to third-party material.
- Add contribution and security policies, issue forms and a pull request checklist.
- License original source code and technical documentation under [MIT](LICENSE). Document [separate rights](RIGHTS.md) for Little Eden, branding, artwork and screenshots.

## 2026-11-24 · Visual Harmony

[PR #34](https://github.com/eden-low/EdenOS/pull/34) · [Changes since Little Eden](https://github.com/eden-low/EdenOS/compare/eb84d5c994681eee0c28a87ac5a12e331d9082f3...0c12b724d388e3a1316d4bc5bb050fa7514ba955)

- Today has a single Capture entry point and more space around its companion. Records, Anime and About received layout and typography updates.
- Command search and avatar loading were refined. Today and Weekly Review handle enlarged text more consistently.
- A week with no workout time now shows zero minutes. Loading and unavailable data have their own states.

## 2026-11-23 · Little Eden

[PR #26](https://github.com/eden-low/EdenOS/pull/26) introduced page-specific companion appearances and motion, with a wardrobe in About Eden. See the [scope and verification record](docs/little-eden-part1-4-release.md).

## 2026-11-18 · Financial privacy

[PR #25](https://github.com/eden-low/EdenOS/pull/25) coordinated startup with the financial privacy lock to keep protected amounts hidden during the transition.

## 2026-11-17 · Startup and mobile navigation

- [PR #19](https://github.com/eden-low/EdenOS/pull/19) updated the Genesis welcome and account flows.
- [PR #21](https://github.com/eden-low/EdenOS/pull/21) adjusted the masthead for device safe areas.
- [PR #23](https://github.com/eden-low/EdenOS/pull/23) corrected the pending-draft warning during PWA updates and improved the mobile drawer in landscape.

## 2026-11-13 · Mobile capture

[PR #11](https://github.com/eden-low/EdenOS/pull/11) added image paste to existing capture flows and currency conversion to MYR before confirmation. Provider availability depends on deployment settings.

## 2026-11-03 · Account boundaries

[PR #9](https://github.com/eden-low/EdenOS/pull/9) separated watch progress and weather caches by account, added the authenticated weather function and restricted Cosmos diagnostics to staging builds.

## 2026-10-11 · V2.1

[PR #6](https://github.com/eden-low/EdenOS/pull/6) covered receipt categories, manual body measurement history, an on-demand network test and Anime keyboard and date handling.

## 2026-09-26 · V2

[PR #1](https://github.com/eden-low/EdenOS/pull/1) brought the approved V2 staging snapshot to `main`. See the [V2 architecture notes](docs/edenos-v2-architecture.md) for the design at that point.
