# Eden OS

**A personal dashboard for money and movement.** Record a lunch expense or a swim, check the draft, and see the confirmed entry in one timeline. At the end of the week, review spending and workouts together.

[Open Eden OS](https://edenos.netlify.app) · [Run locally](#local-development-with-emulators) · [Contribute](CONTRIBUTING.md) · [Report a security concern](SECURITY.md) · [Changelog](CHANGELOG.md) · [License and artwork](#license-and-artwork)

![Today in Eden OS, with command search and the Capture button beside Little Eden](https://github.com/user-attachments/assets/3fbc2098-d344-4701-8fac-73f8666cdd51)

## A day in Eden OS

| Start here | What you can do |
| --- | --- |
| **Today** | Check the monthly balance and weekly activity. Open Capture or use Ctrl / ⌘ + K to jump to another view. |
| **Capture** | Enter an expense or workout manually or with text. Check the suggested fields before confirming a draft. Receipt OCR can run on-device. Optional cloud extraction requires separate configuration. |
| **Finance and Exercise** | Track income, expenses, budgets and savings goals. Record workouts with duration and, when relevant, distance. |
| **Records and Weekly Review** | Find a transaction beside a workout, correct an entry and compare totals for a week. |
| **Anime and Cosmos** | Track viewing progress in a configured catalogue or try a local reflection exercise. Media and external services have separate terms. |

The installable app can reopen its cached shell offline. Saving cloud records needs connectivity. Guest sessions use Firebase anonymous accounts, so a guest session on the hosted site can still create cloud data. Use the local setup below for experiments.

<details>
<summary>About Eden · character and bilingual interface</summary>

![About Eden with a bilingual introduction and the illustrated companion](https://github.com/user-attachments/assets/03d808a1-68a9-40bb-a317-f476033db47f)

</details>

Both screenshots show selected areas of the hosted interface. Account details and personal records are outside the frames.

## How a record reaches the dashboard

```mermaid
flowchart TD
    A["Capture form"] --> B["Editable draft"]
    B -->|Confirm| C["Record repository"]
    F["Firebase Auth"] -->|User identity| C
    C -->|Write| D["Firestore rules"]
    D -->|Allowed| E["User records"]
    E -->|Subscription| G["React state and selectors"]
    G --> H["Today and Records"]
    G --> I["Weekly Review"]
```

- [React pages](frontend/src/pages/) use [state providers](frontend/src/state/) and [selectors](frontend/src/selectors/). Amounts use integer sen. Exercise durations use seconds and distances use metres.
- [Repositories](frontend/src/repositories/) translate domain records to Firestore documents. [Rules](firestore.rules) enforce access to user records. The financial privacy lock controls visibility on screen.
- [Netlify Functions](frontend/netlify/functions/) call [server handlers](frontend/server/) for optional features such as weather and image extraction. Credentials for providers stay on the server. A suggested expense still goes through review.
- [PWA code](frontend/src/pwa/) manages update prompts. The separate [catalogue sync](docs/anime-sync.md) is an operator workflow and is unnecessary for local development.

## Local development with emulators

Use Node.js 24 and npm. For date-sensitive tests, use the `Asia/Kuala_Lumpur` time zone. The frontend and root tooling have separate lockfiles. You can run the frontend checks without a Firebase account or provider keys.

```sh
git clone https://github.com/eden-low/EdenOS.git
cd EdenOS/frontend
npm ci
npm test
npm run lint
npm run build
```

For an interactive session, install Java 21 and run the following in a terminal **at the repository root**. The explicit demo project keeps this exercise separate from the repository's default cloud project.

```sh
npm ci
npx --no-install firebase emulators:start --only auth,firestore --project demo-edenos
```

In a new checkout, create an untracked `frontend/.env.local` with these **local placeholders**. If the file already exists, use a separate checkout to keep its settings intact.

```dotenv
VITE_USE_FIREBASE_EMULATORS=true
VITE_FIREBASE_API_KEY=demo-key
VITE_FIREBASE_AUTH_DOMAIN=demo-edenos.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=demo-edenos
VITE_FIREBASE_STORAGE_BUCKET=demo-edenos.appspot.com
VITE_FIREBASE_MESSAGING_SENDER_ID=123456789000
VITE_FIREBASE_APP_ID=1:123456789000:web:0000000000000000000000
```

In a second terminal at the root, run `npm --prefix frontend run dev` and open the local URL printed by Vite. Choose **Continue as guest**. Try a fictional expense, review it and check that it appears once in Records. The [emulator switch](frontend/src/lib/firebase.ts) applies only to Vite development with Auth on port 9099 and Firestore on 8080. Preview builds do not use this switch. Other features may contact external services, including the daily quote provider. Leave weather, images, account linking and media sync out of this exercise.

To check ownership rules, stop the interactive emulators first. Run this from the root after installing both sets of dependencies.

```sh
npx --no-install firebase emulators:exec --project demo-edenos-rules --only firestore "npm --prefix frontend run test:rules"
```

## License and artwork

Eden OS provides its original source code and technical documentation under the [MIT License](LICENSE). Keep the copyright and permission notices with copies or substantial portions of that material.

Little Eden, the Eden OS brand, original artwork and screenshots are reserved separately. For example, you can reuse the avatar controller under MIT and supply your own character art. See [what to replace in a fork](RIGHTS.md) and the [third-party notices](docs/third-party.md) before redistributing a build.

[Visual Harmony release notes draft](docs/release-notes.md) · [Project history](CHANGELOG.md) · [V2 architecture](docs/edenos-v2-architecture.md)

## Technical reference

The original engineering notes below document individual phases. Their staging scope, rollout instructions and deferred lists describe those phases. Follow the [changelog](CHANGELOG.md) for later additions, including income and weather. The cloud setup and publication steps are for operators managing their own projects. They are unnecessary for the emulator workflow.

[Project structure](#repository-structure) · [Cloud setup](#local-development) · [Validation](#validation-and-production-build) · [PWA](#pwa-status) · [Firebase](#firebase-architecture) · [Access rules](#firestore-security-rules)

## Cosmos Phase 1A: Tarot

Cosmos is available at `/cosmos` through the desktop sidebar, mobile app drawer,
and command navigation. Its single-card reading draws from a local 78-card deck
(22 Major, 56 Minor), with original concise Chinese upright and reversed text.
Each draw uses the browser's cryptographic random-number API. Readings stay in
page memory only; this feature makes no network request, saves no reading, and
has no usage limit.

Source review for this phase:

- [`smallcat419/tarot-card-data`](https://github.com/smallcat419/tarot-card-data)
  declares CC0 1.0 in its README and JSON metadata. Its JSON has 78 unique IDs
  and both meanings for every card, but omits `arcana` on the 56 Minor cards;
  the repository has no standalone license file. No content was copied.
- [`StarTarotOnline/tarot-rws-dataset`](https://github.com/StarTarotOnline/tarot-rws-dataset)
  has 78 English historical records and a CC BY 4.0 license file. It is useful
  as a traditional reference, but no dataset content was imported or translated.

The card-back geometry is original SVG/CSS. No third-party artwork is included.
Future content work may review the concise interpretations with a subject-matter
editor; that review is not part of Phase 1A.

Eden OS is a private Personal OS for seeing the most important parts of the day and capturing trusted personal records without unnecessary complexity.

## Current staging scope

The frontend runs locally against the configured Firebase project and includes:

- The approved EdenOS Design System v1
- A responsive Today dashboard
- A Records timeline with All, Expenses, and Exercise filters
- Quick Expense and manual Exercise capture with validation
- Draft review and editing before confirmation
- Editing and confirmed deletion of expense and exercise records
- Dashboard totals derived from confirmed Firestore records
- Separate expense and exercise domain models
- Firebase Anonymous Authentication and optional Google account linking with browser-local session persistence
- Cloud Firestore as the authoritative source for confirmed expenses and exercises
- Realtime expense and exercise synchronization across Today and Records on the same Firebase user
- Firestore-backed expense creation, editing, and deletion
- Additive UID-scoped Income records with manual create, edit, delete, monthly cashflow reporting, and unified finance history
- Firestore-backed Exercise creation, reading, editing, and deletion, with distance stored in metres and duration stored in seconds
- Installable PWA manifest and EdenOS application icons
- Offline-capable application shell after one successful online load
- Shared online/offline status with guarded cloud mutations
- User-controlled service-worker update prompts

Text Capture, on-device receipt OCR and Weekly Review are available. Check the suggested fields before confirming an expense.

## Repository structure

```text
/
|-- frontend/       React, TypeScript, Vite, and Tailwind application
|-- backend/        Reserved for a later backend phase
|-- firestore.rules  Firestore ownership and domain validation rules
|-- README.md
|-- .gitignore
`-- netlify.toml
```

Important frontend areas:

```text
frontend/src/
|-- components/     Shared EdenOS UI, capture, dashboard, layout, and record components
|-- data/           Preserved legacy local seed data (not an active data source)
|-- domain/         Expense labels and domain helpers
|-- pages/          Today and Records pages
|-- selectors/      Dashboard and timeline derivation
|-- repositories/   Domain repository contracts and Firestore implementations
|-- providers/      Shared browser connectivity state
|-- pwa/            Service-worker registration and update lifecycle
|-- services/       Preserved legacy local-storage abstraction
|-- state/          React Context and reducer state layer
`-- types/          Dashboard and record domain types
```

## Local development

Node.js 20.19+ or 22.12+ is required by Vite 8.

Before running with cloud data, configure the Firebase project:

1. Register a Firebase Web App and copy its Web App configuration values.
2. Open **Security > Authentication > Sign-in method** and enable **Anonymous**. Leave automatic anonymous-user cleanup disabled if the browser identity and its data must remain accessible beyond 30 days.
3. Open **Databases & Storage > Firestore**, create the default database, and choose the intended long-term database location carefully.
4. Publish the repository rules as described under **Firestore Security Rules** below.

```bash
cd frontend
npm install
npm run dev
```

Copy `frontend/.env.example` to `frontend/.env.local` and provide the Firebase Web App configuration:

```dotenv
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
VITE_ANIME_DETAILS_BASE_URL=
```

`frontend/.env.local` is ignored by Git. Restart the Vite development server after changing it. EdenOS validates every required variable at startup and shows a configuration message instead of silently selecting a project. Configuration values are never logged by the app.

### Anime media library configuration

Anime catalogue cards are read from `animes/{externalId}` in Firestore. These
documents contain only searchable list metadata and a precomputed `filterKeys`
array; ordinary clients cannot write them. Heavy detail and authorized playback
data remain outside Firestore at the public, read-only object path
`anime-details/{externalId}.json`. Configure its HTTPS origin with
`VITE_ANIME_DETAILS_BASE_URL`. This value is a public object origin and must not
contain an R2 access key, secret, token, or signed credential.

The versioned detail object contract is:

```json
{
  "schemaVersion": 1,
  "externalId": "stable-safe-id",
  "title": "Title",
  "description": "Optional description",
  "episodes": [
    {
      "episodeNumber": 1,
      "title": "Optional episode title",
      "durationSeconds": 1440,
      "sources": [
        { "label": "Primary", "url": "https://media.example/episode.m3u8", "format": "hls" }
      ]
    }
  ]
}
```

Only HTTPS/HTTP `hls` and `mp4` sources pass client validation. Detail objects
load only after a title opens and are cached in memory for the browser session.
Watch progress uses the authenticated Firebase UID for both anonymous guests and
Google-connected users, with owner-scoped sync at `users/{uid}/animeWatchProgress/{externalId}`.

Catalogue population is handled by the server-only, multi-provider Anime sync
pipeline. It writes raw replayable responses before normalization, merges exact
canonical identities and episodes, uploads R2 details before publishing cards,
and skips unchanged hashes. See [Anime content sync V1](docs/anime-sync.md) for
provider configuration, dry runs, bounded first-run steps, and recovery.

For Netlify, add the same six variables under **Site configuration > Environment variables**. Do not commit real Firebase configuration to this repository.

### Site artwork, boot video and local OCR

Staging and Production use the 16 entries in `frontend/shared/stagingArtwork.ts`. Keep image and video bytes outside Git and the public build directory. Each Netlify Blob in the site store named by `artworkStore` is keyed by its SHA-256 digest. Use the existing Netlify site binding and Node 24 when building the `@netlify/blobs` function. The Firebase Web project ID must be available to Functions as well as builds.

Only the Staging and Production origins serve these files through `/.netlify/functions/eden-art`. All valid Firebase sessions, including Guest, have access. The browser requests only the active scene and screen variant using an ID token in the authorization header. It releases temporary URLs on unmount. The responses are private and uncached. Offline or missing files fall back to the built-in scene or Genesis animation. Existing manual media settings for other builds are unchanged.

Netlify builds for branch-deploy/staging and production/main also verify the same pinned 22-file OCR manifest. Local recognition is available on demand. The app does not automatically send a photo to a cloud service when recognition fails.

### Optional cloud receipt extraction configuration

When explicitly selected, cloud receipt extraction sends a transient image to `/.netlify/functions/receipt-ocr`. The Netlify Function is in `frontend/netlify/functions/`; it verifies the user's Firebase ID token, then uses Gemini structured multimodal extraction. The returned fields are validated before becoming an editable Expense candidate. Only the existing Review and Confirm flow can save an Expense. Ordinary `npm run dev` serves only Vite, so use Netlify Dev when testing this endpoint locally.

Receipt extraction suggests an existing Expense category from the merchant and dominant purchase context. Recognizable restaurants, grocers, petrol stations, pharmacies, and barbershops are checked against that context before accepting the model's category. An unknown or conflicting category stays unselected until the user chooses one; manual Expense entry retains its usual Food default. The user can change every suggested category before Review and Confirm.

For the intended Netlify deploy context, an operator must set these **Functions** environment variables:

1. `EDENOS_GOOGLE_SERVICE_ACCOUNT_JSON`: the Firebase project's server service-account JSON, with `project_id`, `client_email`, and `private_key`, for Firebase Admin ID-token verification and private image-AI budget transactions (verify existing Firestore IAM separately before enabling).
2. `GEMINI_API_KEY`: server-side Gemini API key for receipt extraction.
3. Optionally set `RECEIPT_AI_PROVIDER=gemini`, `RECEIPT_GEMINI_PRIMARY_MODEL=gemini-3.6-flash`, and `RECEIPT_GEMINI_FALLBACK_MODEL=gemini-2.5-flash`. These are the pinned code defaults; no latest-model alias is used. Model changes require a separate regression evaluation.

Keep both credentials out of `VITE_*`, Git, and browser storage. Once Firebase Admin verification is configured, the endpoint safely reports `not-configured` if the Gemini key is absent. The primary model falls back to the secondary model at most once for quota, temporary provider failure, or model unavailability. An uncertain extraction goes directly to editable review without another model call. Fallback is logged without receipt contents or credentials and does not guarantee separate quota. Uploaded files are limited to JPEG, PNG, and WebP. Large phone photos are compressed in browser memory to fit the Netlify Function's binary payload limit; an image that remains too large is rejected. EdenOS does not persist the image in Storage, Firestore, localStorage, IndexedDB, or the function filesystem. Preview object URLs are revoked when replaced, removed, or closed. Gemini's provider-side data handling and retention depend on the applicable Gemini API tier and Google policy; EdenOS cannot control that retention.

### Weather configuration

Weather first calls the authenticated `POST /.netlify/functions/weather` proxy. The Function verifies a Firebase ID token for either a Google or anonymous user, applies a per-UID burst limit, and calls OpenWeather Current Weather with metric units. Add `OPENWEATHER_API_KEY` and the existing `EDENOS_GOOGLE_SERVICE_ACCOUNT_JSON` under **Site configuration > Environment variables**, scoped to **Functions** for each intended Netlify deploy context. Never use a `VITE_` prefix for the OpenWeather key. Missing configuration, upstream authentication or quota errors, provider failures, and timeouts fall back in the browser to the existing keyless Open-Meteo forecast request. Weather remains cached for 20 minutes in the current Firebase UID's session-storage partition.

### Ask Cosmos configuration

Ask Cosmos uses the separate `POST /.netlify/functions/cosmos-reading` endpoint. In addition to the existing Firebase Admin and Gemini credentials, it requires the server-only `COSMOS_AUTHORIZED_FIREBASE_UIDS` comma-separated allowlist; the endpoint fails closed when the allowlist is absent. Production must set `COSMOS_GEMINI_MODEL=gemini-3.1-flash-lite` explicitly; the validated server override remains supported and the code default is the same verified model. Never expose any of these as `VITE_*` variables. `GEMINI_API_KEY` and `EDENOS_GOOGLE_SERVICE_ACCOUNT_JSON` are shared server configuration, so replacing either can affect receipt OCR or other authenticated Functions; `COSMOS_GEMINI_MODEL` does not change receipt OCR model selection. See [`frontend/src/cosmos/COSMOS_AI.md`](frontend/src/cosmos/COSMOS_AI.md) for request schemas, consent, minimization, prompt rules, failure behavior, and mocked local testing, and [`docs/cosmos-production-release.md`](docs/cosmos-production-release.md) for the approval-gated Production checklist.

## Validation and production build

### Estimated Calories and account settings

Account settings live at `users/{uid}/settings/preferences`. The optional fields are
`bodyWeightKg` (20–500 kg, one decimal place), `monthlyBudgetSen` (one recurring
monthly spending limit in integer sen), and `savingsGoalSen` (one target amount in
integer sen, with no deadline or progress tracking). The document has a server
`updatedAt` timestamp. The same UID owns settings and records, including for a
guest account that is later linked to Google.

Body Metrics preserves the current weight and height in this settings document. Each
manual measurement also creates one immutable record at
`users/{uid}/bodyMeasurements/{measurementId}` with `kind`, `value`, and a server
`recordedAt` timestamp. The settings update and history creation share one Firestore
transaction. Repeating the same submission ID does not create another record.
Existing settings values remain visible without a fabricated historical date or
backfill. The new collection is readable and creatable only by its owner; prior
settings writes remain valid under the expanded rules.

Estimated Calories are derived from the current weight and Exercise record; kcal
is never written to Firestore. The formula is `MET × 3.5 × kg / 200 × minutes`.
The result keeps fractional kcal internally and is rounded to the nearest whole
kcal for display. Missing weight, invalid duration, and unsupported activities
show no number. An old Exercise without intensity uses the default below.

MET source: [2024 Adult Compendium of Physical Activities](https://pacompendium.com/adult-compendium/).

| Canonical activity | V1 mapping | Compendium code | MET | Default |
| --- | --- | --- | ---: | --- |
| Badminton | Social singles/doubles (Moderate) | [15030](https://pacompendium.com/sports/) | 5.5 | Yes |
| Badminton | Competitive (Vigorous) | [15020](https://pacompendium.com/sports/) | 7.0 | No |
| Running | Self-selected pace (Vigorous) | [12145](https://pacompendium.com/running/) | 10.5 | Yes |
| Gym | General health club exercise (Moderate) | [02060](https://pacompendium.com/conditioning-exercise/) | 5.5 | Yes |

Running pace and Gym workout details are not captured, so V1 uses the general
Compendium entries instead of offering artificial intensity choices. Budget
remaining is the configured monthly limit minus actual spending in the current
month; it can be negative when spending exceeds the limit.

### Daily Quote

Today requests one sentence from Hitokoto's [public V1 sentence API](https://developer.hitokoto.cn/sentence/)
using literature (`d`), original (`e`), poetry (`i`), and philosophy (`k`), with
the API's `max_length=40` parameter. The browser caches the selected sentence
and UUID by its local calendar date. Refreshing or revisiting Today on the same
date uses that cache; the next local date requests a new sentence. A failed
request uses the previous cached sentence or a quiet built-in fallback, and
waits 30 minutes before another attempt. The request times out after 5 seconds.
This optional content is never stored in Firestore.

### Weather V1

Today uses the [Open-Meteo Forecast API](https://open-meteo.com/en/docs) for a
one-day summary. No API key, Netlify Function, or Firestore location setting is
needed. The app asks for browser geolocation only after the user selects
**Enable weather**. It rounds coordinates to two decimals for the request and
keeps them in browser session storage, together with a normalized forecast.
Weather is reused for 20 minutes; a recent cached result can remain visible
for up to two hours if a refresh fails. There is no polling. The displayed
temperatures are rounded to whole degrees Celsius. The Weather attribution
links to Open-Meteo, whose free API requires non-commercial use and attribution.

### Local validation

```bash
cd frontend
npm run lint
npm run build
```

The production output is generated in `frontend/dist/`.

## PWA status

EdenOS is installable with a standalone manifest, dark EdenOS theme colors, and original 192px, 512px, maskable, and Apple touch icons. The icon source is `frontend/public/icons/edenos-icon.svg`; regenerate its raster assets with:

```bash
cd frontend
npm run generate:pwa-assets
```

`vite-plugin-pwa` generates the service worker during production builds. It precaches the HTML shell, fingerprinted JavaScript and CSS, and local static assets. Navigation falls back to the cached application shell after a successful online load. No runtime caching rule intercepts Firebase Authentication or Firestore traffic, and Firestore offline persistence is not enabled.

Connectivity is observed once by the shared `ConnectivityProvider`. While EdenOS remains open, the last server-confirmed in-memory expense and exercise snapshots may remain visible offline alongside an offline indicator; they are not represented as current cloud data. A fully offline reopen can render the cached app shell, but cloud records remain unavailable if there is no in-memory snapshot.

Expense and exercise drafts may be prepared offline, but create, edit, and delete operations require connectivity and use Firestore transactions. Failed confirmations preserve the active draft for retry; closing Capture requires explicitly discarding unconfirmed work. There is no offline mutation queue or persistent draft storage.

Service-worker updates use a prompt. EdenOS never force-refreshes automatically. If an unconfirmed draft exists, the user must explicitly acknowledge that updating will discard it before the new version is activated and the page reloads. Dismissing the prompt suppresses it for the current session.

PWA installation does not change Firebase identity semantics. Anonymous identity remains tied to a browser profile and origin; installing EdenOS on another device does not share the desktop browser's UID.

### Production PWA testing

Service workers are disabled during normal Vite development. Test the generated production behavior on localhost, which browsers treat as a secure context:

```bash
cd frontend
npm run build
npm run preview -- --host 127.0.0.1
```

In browser developer tools:

1. Open **Application > Manifest** and verify the standalone manifest and icons.
2. Open **Application > Service Workers** and verify `sw.js` is activated and controls the page.
3. Load EdenOS online once, switch the browser network to Offline, then reload and verify the EdenOS shell appears.
4. Confirm that offline expense and exercise create, edit, and delete attempts show a retryable explanation without changing trusted records.
5. Restore the network and retry, verifying one Firestore record and one dashboard update.

Netlify serves `sw.js` and `manifest.webmanifest` with revalidation headers. Fingerprinted Vite assets can remain content-addressed and long-lived, while the service worker and manifest are checked for updates. Firebase requests are not added to Workbox runtime caches.

## Firebase architecture

```text
Firebase initialization
        |
browser-local auth session restoration
        |
existing user or explicit guest / Google choice
        |
authenticated UID
        |
React state/actions
        |
Separate Expense and Exercise repositories
        |
Cloud Firestore realtime subscription
```

Firebase is initialized once in `frontend/src/lib/firebase.ts` with the modular Web SDK. Authentication uses browser-local persistence and waits for session restoration before showing the app or an account choice. When no session exists, the user can continue anonymously or sign in with Google. An existing guest can connect Google through Account; the SDK links the Google provider to the current Firebase user, retaining the UID. Only a connected Google user can sign out. Signing out returns to the account choice without automatically creating a new guest.

Confirmed expenses are stored at:

```text
users/{uid}/expenses/{expenseId}
```

Confirmed exercises are stored at:

```text
users/{uid}/exercises/{exerciseId}
```

Exercise V1.1 supports realtime reading, idempotent manual creation, editing, and confirmed deletion. Distance is stored as optional integer metres and duration as integer seconds. Exercise mutations preserve `createdAt`, update `updatedAt` with a server timestamp, and flow back into the UI through server-confirmed realtime snapshots.

The domain-specific Firestore repositories own all SDK calls and map Firestore timestamps into ISO strings used by the existing domain models. UI components do not depend on Firestore document types. Drafts remain local and in memory; Firestore receives an expense or exercise only after confirmation.

Anonymous identity is specific to a browser profile and origin. Linking Google upgrades that same Firebase user so another device can sign in to its UID and read the existing collections. Conflicting Google accounts are not merged or migrated.

To enable Google sign-in, open **Firebase Console > Authentication > Sign-in method > Google**, enable the provider, and configure its required support email. In **Authentication > Settings > Authorized domains**, include each domain that serves EdenOS. Anonymous sign-in remains enabled for guests. Local development may require explicitly authorizing `localhost`.

## Firestore Security Rules

The prepared rules are in `firestore.rules`. They allow an authenticated user to access only their own expense, income, and exercise collections, validate each domain separately, preserve `createdAt` on updates, and deny every unrelated path by default.

Rules are deployed automatically when relevant rule or Firebase configuration files change on `main`, using `.github/workflows/deploy-firestore-rules.yml` and the `FIREBASE_SERVICE_ACCOUNT` repository secret. To apply them manually in Firebase Console instead:

1. Open **Databases & Storage > Firestore > Rules**.
2. Replace the editor contents with `firestore.rules`.
3. Review the selected Firebase project and publish the rules.

The Firebase Web configuration is not a security boundary; UID ownership is enforced by these rules.

## Previous local persistence

Phase 2A used `localStorage` key `edenos.expenses.v1`. Phase 2B leaves that data untouched, does not read it as the active expense source, and never uploads or deletes it automatically. Manual migration may be considered later.

New anonymous users begin with empty Firestore expense and exercise collections. Today shows real Firestore-derived spending and exercise activity, while unconfigured budget, savings-goal, and exercise-target values remain neutral rather than displaying demo data. Demo records are never seeded into Firestore or mixed into Firebase-backed calculations.

## Intentionally deferred

- Email/password login, account merging, and multi-profile identity
- Firebase Storage, Cloud Functions, and broader backend services
- AI-generated insights and other capture modes
- IndexedDB, Firestore offline persistence, and offline mutation synchronization
- Calendar and Today's Schedule
- Tasks, Playlist, Focus Timer, Habits, Deadlines, Notes, and Weather
- Income workflow and broader financial reporting

Calendar and Schedule, Tasks, and Playlist are approved backlog modules, but they come after the core finance workflow.

Firestore offline synchronization remains future work. The PWA caches its shell and static assets. On-device OCR resources are cached on demand.

## Image AI cost protection (Phase 02A)

Cloud extraction for receipts, fitness screenshots and transaction screenshots requires a verified Google identity, a server-only UID allowlist and atomic Firestore budget reservations. Guest sign-in/linking and manual records remain available. Missing policy, disabled configuration or unavailable budget storage rejects paid extraction before Gemini. Cosmos retains its existing authorization.

Functions require `IMAGE_AI_ENABLED` and `IMAGE_AI_SCOPE` (production/staging) matching the trusted build context. These settings have no `VITE_` prefix. Builds outside approved Netlify branches are disabled. The local policy v3 candidate uses a 90-second application lease and a further five-minute cooldown for unresolved requests. A retired lease can free application capacity while Gemini may still be processing the old attempt. Started attempts remain spent and the original request cannot be replayed. The v3 template defaults to disabled and existing v2 policies fail closed. [Image AI operations and recovery](docs/security-image-ai-operations.md)

For isolated budget tests, start the local Firestore Emulator with project `demo-edenos-rules`, set `FIRESTORE_EMULATOR_HOST=127.0.0.1:8185`, then run `npm run test:image-ai-emulator` from `frontend`. Never point this command at a live project. Existing `test:rules` adds negative access checks for the private budget namespace.

The three original Lambda handlers derive request deadlines from native `getRemainingTimeInMillis()`, capped at 45 seconds with separate response and settlement margins. Missing or insufficient native time fails closed. Fallback requires time for a full model attempt and accounting. The request clock limits dispatch and settlement, while Firestore governs the independent application lease. The operations guide covers timing and rollout requirements.

Temporary runtime diagnostics are disabled by default and require a separately approved staging-only capability and bounded time window. They inspect the same three Lambda entrypoints and Admin instances without OCR/provider or business-data operations. See [Runtime diagnostics](docs/security-runtime-diagnostics.md) for local tests, deployment approval, evidence limits and removal; observed remaining time alone never verifies the maximum execution window.
