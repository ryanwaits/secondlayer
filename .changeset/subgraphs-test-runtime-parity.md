---
"@secondlayer/subgraphs": patch
---

Match production runtime behavior in the local subgraph test runner: decode `print_event` uint/int fields as `bigint`, decode `contract_call` `event.input` from ABI, dispatch multi-source events in chronological `(block_height, tx_index, event_index)` order with block commits, fail closed on any handler error, deduplicate and paginate `--recent` print fetches, and expose top-level event IN keys and `increment`/`upsert`/`update` OUT traces.
