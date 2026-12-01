# Changelog

## 0.1.3, 2026-12-01
- X and GitHub buttons in the hero, header and footer, from the settings. An empty setting shows Soon.
- Token bar: Coming soon until the contract address is set, then Copy, Explorer, Buy on Pons and Chart.
- GET /site.json. Open pages poll it every 15 seconds and follow a change without a reload.
- The site address is clappermarkets.com in canonical and preview tags.
- Public repository files and a secret scan.

## 0.1.2, 2026-12-01
- Operator panel at /admin: settings, banner, status cards, keeper, RPC, errors. No function over staked USDG.
- Proof endpoints: /api/v1/proof, /api/v1/sources, /api/v1/tx/:hash, /api/v1/burns, /api/v1/uptime, /api/v1/tests, /.well-known/clapper.json.
- /verify recomputes a settlement from the chain.
- Status cards, honesty line, live network card, help assistant.
- /rpc answers an explicit list of methods. It used to block by name and let eth_sendUnsignedTransaction through to the fork.

## 0.1.1, 2026-12-01
- Redesign: the orb, market emblems, app shell. CLI and SDK package. RPC mirror failover.

## 0.1.0, 2026-11-30
- Contracts, keeper, API and site on a local fork of Robinhood Chain.
