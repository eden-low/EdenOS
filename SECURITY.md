# Security policy

Eden OS handles personal financial records, workouts and optional image inputs. Keep reports about possible data exposure private, even if the affected account is yours.

## How to report a concern

1. Open [Security advisories](https://github.com/eden-low/EdenOS/security/advisories). If **Report a vulnerability** is available, use that private form.
2. If the button is missing, [request a private contact](https://github.com/eden-low/EdenOS/issues/new?title=Private%20contact%20request&body=Please%20provide%20a%20private%20way%20to%20contact%20the%20maintainer.). This request is **public**. Use only the prefilled message. Wait for the maintainer to provide a private channel before sharing any details. If even revealing your interest is sensitive, skip the public request.
3. Keep details out of public issues, pull requests, commits, build logs and attachments. A closed issue is still public.

Once a private channel is available, include the affected commit or page, what you expected, what happened, and the impact. Use a short example with invented data and describe the environment. Remove identifiers, tokens, addresses, precise locations, financial amounts and any identifying images. Never send a real credential or a document from another account.

## Testing safely

Use local emulators and accounts you control. Avoid production, shared staging, third-party services and paid model calls. If unexpected data appears, stop. Do not copy it or try to establish how many people are affected.

If you exposed a secret you control, revoke or rotate it at the provider promptly. Deleting a visible copy does not invalidate it. Send only the provider name, location of exposure and approximate time through the private channel.

## Scope and updates

Please identify the exact revision, including when the issue affects a preview. The current `main` branch is the reference for reports. There is no published maintenance window or backport policy for older snapshots. The maintainer can use a private advisory to coordinate a fix and agree on disclosure timing. Acknowledgement and fix dates depend on the report.
