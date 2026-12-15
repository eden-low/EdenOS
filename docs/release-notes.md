# Visual Harmony · release notes draft

**Snapshot** [0c12b72](https://github.com/eden-low/EdenOS/commit/0c12b724d388e3a1316d4bc5bb050fa7514ba955) merged on 24 November 2026 UTC in [PR #34](https://github.com/eden-low/EdenOS/pull/34). These notes cover the [changes since Little Eden](https://github.com/eden-low/EdenOS/compare/eb84d5c994681eee0c28a87ac5a12e331d9082f3...0c12b724d388e3a1316d4bc5bb050fa7514ba955). This draft has no assigned version or release tag.

## What changed

Open Today to find one Capture action next to command search. The dashboard gives the companion room to move without covering the controls. Expense categories remain readable at larger text sizes. Records, Anime and About Eden have updated layouts.

An empty workout week now shows **0 min**. A week that is still loading or could not be fetched keeps its own status, so a missing result is easier to distinguish from a genuine zero.

## Verification for maintainers

- Compare the dashboard and Weekly Review at normal and enlarged text sizes. Check keyboard focus in command search.
- Check an empty week, a workout with a positive duration and an unavailable data source. Compare the summary and weekly exercise card.
- Check avatar placement while opening and closing Capture on narrow and wide screens. Use synthetic records.

The merged changes cover [Today](https://github.com/eden-low/EdenOS/pull/27), [companion placement](https://github.com/eden-low/EdenOS/pull/28), [readability](https://github.com/eden-low/EdenOS/pull/29), [page layouts](https://github.com/eden-low/EdenOS/pull/30), [avatar loading and command search](https://github.com/eden-low/EdenOS/pull/31), [enlarged layouts](https://github.com/eden-low/EdenOS/pull/32) and [zero duration](https://github.com/eden-low/EdenOS/pull/33). See the [asset derivation record](visual-harmony-d2-final-assets.md) for the two static poses.

This snapshot excludes later work in staging and subsequent design experiments. It describes no change to hosted OCR availability. For earlier milestones, see the [changelog](../CHANGELOG.md).
