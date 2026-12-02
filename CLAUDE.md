# Development guidance

`override.js` is the editable source of truth. Read `README.md` when changing configuration or routing semantics; read `FIXES.md` when changing failure handling, listener overrides, residential UDP, or rule precedence.

## Current contract

Clients call `main(config)`; tests can pass `options`. The v2.2.2 function builds on a copy and leaves the caller's object unchanged. Default `lockdown` catches build errors and returns a minimal rejection configuration; `throw` propagates the error. Explicitly disabled TUN stays disabled during lockdown.

Multi-account listeners default to five loopback-only ports with guarded IN-PORT routing. Reject bypassRules=true and all existing listener name/port collisions. Group inheritance is forward-only; pure-provider groups retain both head proxies and use. Preserve valid account ports as reject-only listeners when later validation fails. Multi-account node choices are not proof of distinct public IPs or application isolation.

Top-level tunnels are removed. Static and inline nodes share sanitization; every provider enforces type and reserved-name exclusions for subsequent kernel payload parsing. Treat generated group names as reserved across static and provider nodes. Resolve options through own properties at every level, including the failure wrapper.

Keep runtime code compatible with the existing JavaScript host and free of Node-only APIs. Node standard-library APIs belong in scripts and tests. Read options through own-property checks; maintain the distinction between business routing and node/DNS bootstrap traffic.

## Validation before delivery

Run from the repository root:

```bash
node --check override.js
node --test test/test-override.js
node scripts/strip-comments.js
node scripts/gen-verify-config.js
bash scripts/privacy-scan.sh
git diff --check
```

For routing, DNS, listener, provider or failure-path changes, also run:

```bash
node scripts/validate-mihomo.cjs /path/to/mihomo
```

The optional argument after the executable selects the kernel data directory. This command checks configurations, not a proxy service. Report the tested kernel version and distinguish configuration acceptance from real network behavior.

Generate `override.min.js`, `override-v<version>.js` and `verify/*.json` with the scripts above. The versioned full copy must be byte-identical to `override.js`; its filename comes from the source header. When bumping the version, remove the previous versioned copy. This repository starts from the v2.1.3 snapshot; earlier releases are absent from main history. The comment stripper checks fixture equivalence and idempotence; generated artifacts should match a fresh build. Scripts using temporary executable files must clean them in `finally` blocks.

## Publication hygiene

Commit documentation/private fixture addresses and sample credentials only. Keep real credentials, subscription URLs, local machine paths, downloaded runtimes, databases and `.validation/` out of commits. Use GitHub noreply commit metadata. Run the privacy scan before staging and after committing; a missing local blacklist must be reported as a skipped check.

If already-published history fails the metadata check, preserve history and run `bash scripts/privacy-scan.sh --since <published-baseline>`. This retains the full file scan and checks only new commit identities; report the baseline limitation. Public routing network bases require explicit review before being added to the address whitelist.
