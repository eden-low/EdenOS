# Code, data and artwork

The [Eden OS MIT License](../LICENSE) covers the project's own code and technical documentation as described in [rights and reuse](../RIGHTS.md). Third-party materials keep their own terms. See the [runtime notices](../frontend/public/THIRD_PARTY_NOTICES.txt) and [frontend lockfile](../frontend/package-lock.json) for details.

## Materials in the repository

| Material | Source and treatment |
| --- | --- |
| City and timezone fields | [GeoNames](https://www.geonames.org/) cities15000, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Eden OS selects and reformats a subset. It retains source identifiers and uses browser time zone rules. See [birthplace data](../frontend/src/cosmos/BIRTHPLACE_DATA.md). |
| I Ching | [Source notes and MIT notice](../frontend/src/cosmos/ICHING_DATA_SOURCES.md) cover the adapted fields from godcong/yi. The CC0 translation data from jesshewitt/i-ching served as a structural cross-check. |
| Calendar and chart calculations | [Astronomy Engine](../frontend/src/cosmos/ASTROLOGY_CALCULATION.md), [lunar-typescript](../frontend/src/cosmos/BAZI_CALCULATION.md) and [iztro](../frontend/src/cosmos/ZIWEI_CALCULATION.md) use MIT terms. Keep their respective notices. |
| Chart test values | [Astrology tests](../frontend/src/cosmos/astrologyAdapter.test.ts) use [RoxyAPI benchmark](https://github.com/RoxyAPI/astrology-api-benchmark) reference values. Retain the [Roxy Labs notice](#roxy-labs-benchmark-notice) with copies. |
| Tarot | The [source review](cosmos-phase-1a.md) describes original text and card geometry. The two datasets reviewed there were references only. |
| Activity estimates | [Four mappings](../frontend/src/domain/estimatedCalories.ts) reference the [2024 Adult Compendium of Physical Activities](https://pacompendium.com/). Preserve the source codes, values and citation. |
| Interface icons | [Lucide](https://lucide.dev/license) includes ISC terms and an MIT notice for Feather-derived icons. Retain both where applicable. Treat the [Eden OS app icons](../frontend/public/icons/) separately. |
| Characters and screenshots | Little Eden, original artwork, screenshots and branding are [reserved separately](../RIGHTS.md#reserved-artwork-and-branding). The [base design notes](eden-avatar-part1a.md) and [derivation record](visual-harmony-d2-final-assets.md) describe preparation. Verify permissions for the original references before reuse. |

## Dependencies and external content

The [application manifest](../frontend/package.json) includes MIT packages such as React and Radix, and Apache-2.0 packages such as Firebase, HLS.js, class-variance-authority and the Google Gen AI SDK. The [root tooling](../package.json) has a [separate lockfile](../package-lock.json). A lockfile entry alone does not show whether a package is distributed to browsers, bundled in a function or used only by a build tool.

Review actual client chunks, service worker, function packages and any redistributed tooling before shipping. Include applicable copyright, license and NOTICE files with each distribution. The current runtime notice covers Astronomy Engine, GeoNames and iztro. Check the remaining notices separately, including lunar-typescript, I Ching data, Lucide and bundled framework code.

Hitokoto quotes, weather from OpenWeather and Open-Meteo, model output, and Anime catalogues, artwork and streams have separate terms. Check the provider, context of use and attribution requirements. Access to a feed does not establish redistribution rights. Use invented fixtures for contributions. See the [sync guide](anime-sync.md) for the boundary between catalogue metadata and media.

## Roxy Labs benchmark notice

[Upstream license](https://github.com/RoxyAPI/astrology-api-benchmark/blob/HEAD/LICENSE) for the benchmark reference values in the astrology tests.

```text
MIT License

Copyright (c) 2026 Roxy Labs

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
