---
"@secondlayer/mcp": major
---

The server registers 20 tools at most. Removed: `subgraphs_spec`, `subgraphs_scaffold`, `subgraphs_reindex`, `subgraphs_backfill`, `subgraphs_stop`, `subgraphs_gaps`, `subgraphs_operations`, `subgraphs_delete`; every webhook tool except `webhooks_list` and `webhooks_deliveries`; the archive, instance and codegen tools; `credits_balance`; `account_create_key`, `account_list_keys`, `account_rotate_key`; `index_discover`, `index_ft_transfers`, `index_nft_transfers`, `index_contract_calls`, `index_blocks`, `index_transactions`, `index_rune`; `streams_dumps`. Use `secondlayer <noun> ... --json` or REST for these. New: `proofs_verify_block` and `billing_status`. The hosted `/mcp` server serves `billing_status` and `proofs_verify_block`.
