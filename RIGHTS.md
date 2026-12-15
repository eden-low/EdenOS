# Eden OS rights and reuse

## MIT scope

The [MIT License](LICENSE) covers original Eden OS source code and technical documentation that the project has the right to license. This includes application logic, tests, scripts, rendering code and technical prose. Keep the copyright and permission notices in copies or substantial portions of the covered material.

## Reserved artwork and branding

All rights in the following material are reserved by the respective rights holders, to the extent protected by law. These items are outside the MIT grant, including when embedded in code or documentation. The project grants no trademark rights or endorsement.

| Material | Where to look |
| --- | --- |
| Little Eden character design, poses, outfits and animation frames | [Avatar artwork](frontend/src/components/avatar/assets/) and [About Eden artwork](frontend/src/about/assets/) |
| Eden OS, EdenOS and Little Eden names and wordmarks as brands, logos and app icons | [App icons](frontend/public/icons/) and the inline `genesis-brand` SVG in [the welcome screen](frontend/src/boot/GenesisBootSequence.tsx) |
| Original illustrations and decorative graphics | The `today-lotus-art` SVG in [Today](frontend/src/components/dashboard/LotusBackdrop.tsx) and the card-back artwork in [Cosmos](frontend/src/cosmos/TarotCardVisual.tsx) |
| Screenshots and promotional images | The Today and About Eden images in the [README](README.md), including externally hosted copies |

The distinction also applies within a file. For example, the [avatar controller](frontend/src/components/avatar/avatarMachine.ts) and the code that positions a sprite are MIT licensed. The illustrated character and sprite images are reserved.

## Before distributing a fork

1. Keep the [MIT notice](LICENSE) with the covered code and technical text.
2. Use your own branding, replace reserved artwork and remove or replace screenshots unless you have separate permission or another legal basis for use. Check inline SVGs, the app manifest, generated icons and bundled assets as well as the source folders.
3. Review the [third-party inventory](docs/third-party.md). Dependencies, datasets, reference values and external media keep their own terms. Preserve the applicable notices in your distribution.

For permission to reuse a specific Eden OS asset, [contact the maintainer](https://github.com/eden-low/EdenOS/issues/new/choose) with its path and intended use. Share only public information. This notice leaves any rights you already have under applicable law or separate agreements intact.
