# Security scan

Written by `npm run secrets` (scripts/secret-scan.mjs), 2026-12-01 08:17 UTC.

- Result: **clean, 0 problems**
- Tree: 221 files that git tracks or would track. Ignored files are not published and not scanned.
- History at scan time: 3 commit(s), 217 file versions, every object in the store. The commit that adds this report comes after the scan.
- Commit identities: CLAPPER <dev@clapper.invalid>
- Exact values compared: 2 secret value(s) from this machine's .env and ADMIN-PASSWORD.txt. No value is printed here.

## Rules

- Anthropic key
- OpenAI style key
- AWS key id
- Google key
- GitHub token
- Slack token
- npm token
- Telegram bot token
- PEM private key
- 64 hex value
- JWT
- URL with a password
- Secret assigned
- Filled env line
- Email
- User folder
- Private files by name (.env, ADMIN-PASSWORD, data, logs, journals, keys)
- A commit identity other than the neutral one

## Problems

None.

## Matches reviewed and allowed

- config/fork.json: 64 hex value, deploy transaction hashes on the local fork
- scripts/secret-scan.mjs: Email, neutral identity, reserved test domain or the co-author line
- test/admin.test.mjs: Email, neutral identity, reserved test domain or the co-author line
- commit 071e1d5d: Email, neutral identity, reserved test domain or the co-author line
- commit 234b79ad: Email, neutral identity, reserved test domain or the co-author line
- commit db291816: Email, neutral identity, reserved test domain or the co-author line
