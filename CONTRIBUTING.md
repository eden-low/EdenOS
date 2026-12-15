# Contributing to Eden OS

Eden OS connects everyday spending, exercise and weekly reviews. A useful first contribution can be as small as a reproducible example of a date boundary or an unclear step in the setup guide.

Submit original code and technical documentation only if you can share them under the [MIT License](LICENSE). You retain your copyright. For artwork, branding or external data, first [open an issue](https://github.com/eden-low/EdenOS/issues/new/choose) to discuss provenance and permissions without uploading the material. See [rights and reuse](RIGHTS.md) and the [third-party inventory](docs/third-party.md).

Report suspected vulnerabilities through [SECURITY.md](SECURITY.md).

## Reproduce a problem locally

Use Node.js 24, npm and a clean checkout. Run the following from the repository root. The frontend has its own lockfile.

```sh
cd frontend
npm ci
npm test -- src/pages/TodayPage.test.tsx
npm run lint
```

For an interactive session, use the [local emulator setup](README.md#local-development-with-emulators). Never point a reproduction at the hosted app or a shared Firebase project. Use synthetic records and keep provider keys out of the browser.

| Change | Useful checks |
| --- | --- |
| Documentation | Follow the links, run the examples that apply, and run `git diff --check` |
| Capture or records | Test a draft, confirm once, then compare Today and Records. Include invalid input and offline behaviour. |
| Totals or dates | Check local midnight and month boundaries with `TZ=Asia/Kuala_Lumpur`. Check zero values separately from loading and errors. |
| Interface | Check a narrow layout, keyboard focus and enlarged text. Use synthetic data for screenshots. |
| Data access | Use the Firestore emulator to check the owner, a second user and a signed-out request. |

Run the full checks for code changes from `frontend/` with `npm test`, `npm run lint` and `npm run build`. The build includes TypeScript. Run the [rules check](README.md#local-development-with-emulators) from the repository root when it applies.

## Propose a change

- Agree on the target branch with the maintainer. Use a focused topic branch and keep documentation, security work and interface changes separate.
- Describe the user-visible result, link the issue, and list checks that ran and any you skipped. Explain changes to permissions, costs or external requests.
- Remove account identifiers, personal records, local paths, raw logs and credentials. Use an appropriate Git author email. Keep local environment files and build output out of Git.
- Identify the source, license, attribution and modifications for any external code, data or artwork. Keep existing notices intact.
- For documentation-only work, include `[skip netlify]` in each commit message and in the PR title to avoid an unnecessary branch build or Deploy Preview. Keep relevant checks enabled for code changes.

A pull request is for review. Merges, deployments, cloud configuration, data syncs and releases require separate maintainer approval.
