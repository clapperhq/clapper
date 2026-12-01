# clapper

Pool markets on stocks, ETFs and crypto, settled by Chainlink rounds. This package reads them, quotes a stake, stakes, claims and watches odds, from a terminal or from code.

Clapper runs on a local fork of Robinhood Chain today. The package talks to a running Clapper server (`http://127.0.0.1:5360` unless you set `CLAPPER_URL`). It is not on the npm registry yet; install the tarball a running server offers (`npm install http://127.0.0.1:5360/download/clapper-0.1.0.tgz`) or, in the repository, `npm install ./packages/clapper`.

## Commands

```
clapper markets [--open] [--symbol NVDA] [--json]
clapper market <id>
clapper quote <id> yes|no <amount>
clapper stake <id> yes|no <amount>          dry run
clapper stake <id> yes|no <amount> --yes    sends
clapper claim <id> [--yes]
clapper portfolio <address>
clapper watch <id>
clapper status
```

`stake` and `claim` send nothing until you add `--yes`. The key is read from `CLAPPER_PRIVATE_KEY` and nowhere else. Use a throwaway key.

## SDK

```js
import { createClapper, formatUsdg } from "clapper";

const clapper = createClapper();
const q = await clapper.quote(8, true, "10");
console.log(formatUsdg(q.payout), "USDG back if YES wins");
```

`markets`, `market`, `feeds`, `status`, `activity`, `portfolio`, `quote`, `stake`, `claim` and `events` are the methods. Amounts are strings like `"12.5"` or 6-decimal bigint units. Node 18 or newer. One dependency: viem.
