---
"@secondlayer/sdk": minor
---

`index.state.list` and `walk` read a contract's current state: the latest value of every key, optionally for one `principal` and as of `atHeight`. Map keys whose latest write is a delete are omitted.
