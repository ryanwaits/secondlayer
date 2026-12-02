---
"@secondlayer/cli": patch
---

`config set` reads the stored config without environment overrides and writes it atomically through a temp file and rename. Session writes use a unique temp file so concurrent writers in one process cannot collide.
