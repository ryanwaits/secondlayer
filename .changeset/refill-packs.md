---
"@secondlayer/cli": patch
"@secondlayer/sdk": patch
---

Credit packs now include $250 and $500, for `secondlayer credits buy --pack` and `secondlayer credits refill --pack`. Auto-refill checks every 2 minutes and retries a declined card once before turning off.
