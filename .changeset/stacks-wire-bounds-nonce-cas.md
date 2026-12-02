---
"@secondlayer/stacks": patch
---

Wire serializers reject overflowing and negative integers, non-20-byte c32 hashes, malformed contract principals and unknown post-condition principal types. `bytesToAscii` decodes large strings in chunks, and `parseUnits`/`formatUnits` require integer decimals. Nonce reconciliation resets by compare-and-set so in-flight reservations survive, `postgresStore` creates its table once and tolerates concurrent creation, `sponsorTransaction` releases its nonce on any failure, the reconciler stops cleanly and never overlaps, and `hiroNonceSource` ignores already-confirmed gaps.
