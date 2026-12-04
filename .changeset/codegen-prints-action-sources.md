---
"@secondlayer/subgraphs": minor
"@secondlayer/cli": patch
---

`sl codegen prints` types `where: { action }` sources as runtime sees them: `topic: 'print'` with the `action` literal first in `data`, one group per source. Exports `topicsForPrintSource`, `isActionGroup`, `ACTION_PRINT_TOPIC` and `PrintSourceSelector`.
