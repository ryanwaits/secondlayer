/**
 * Read-only production smoke sweep for Secondlayer.
 * Replaces the copy-paste bash/SQL/python probes formerly in .agents/skills/prod-smoke/SKILL.md.
 *
 *   bun scripts/ops/prod-smoke.ts             run read-only sweep (requires SSH to core-server)
 *   bun scripts/ops/prod-smoke.ts --api-only  run public HTTP probes only (no SSH)
 */

export const BASELINES = {
	minBlocks: 8_250_000,
	minAccounts: 3,
	minApiKeys: 12,
	maxPgConnections: 150,
	expectedApiReplicas: 2,
	unusedLargeIndexBytes: 1_073_741_824,
	knownUnusedLargeIndexes: [
		"events_recipient_height_idx",
		"events_sender_height_idx",
		"blocks_hash_idx",
	] as readonly string[],
	billingDriftBaseline: { "005f2b11": 9_941_635 } as Record<string, number>,
	sbtcTokenContract: "SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token",
} as const;

export type UnusedIndexEntry = {
	name: string;
	size: string;
	bytes: number;
};

export type ProbeStatus = "pass" | "fail" | "na" | "skip";

export type ProbeResult = {
	phase: string;
	status: ProbeStatus;
	summary: string;
	flags?: string[];
};

export type DecoderHealthEntry = {
	decoder: string;
	status: string;
	lag_seconds: number | null;
	checkpoint_block_height?: number | null;
	tip_block_height?: number | null;
	last_decoded_at?: string | null;
};

export function evaluateContainers(lines: readonly string[]): {
	ok: boolean;
	flags: string[];
} {
	const flags: string[] = [];
	let apiReplicas = 0;
	for (const raw of lines) {
		const line = raw.trim();
		if (!line) continue;
		const [name, ...rest] = line.split(/\s+/);
		const status = rest.join(" ");
		if (!name) continue;
		if (/^secondlayer-api-\d+$/.test(name)) {
			if (status.startsWith("Up")) apiReplicas++;
			else flags.push(`${name}: ${status}`);
			continue;
		}
		if (
			name === "secondlayer-migrate-1" ||
			name === "secondlayer-testnet-testnet-migrate-1"
		) {
			if (!status.startsWith("Exited (0)")) flags.push(`${name}: ${status}`);
			continue;
		}
		if (!status.startsWith("Up")) {
			flags.push(`${name}: ${status}`);
		}
	}
	if (apiReplicas !== BASELINES.expectedApiReplicas) {
		flags.push(
			`expected ${BASELINES.expectedApiReplicas} api replicas, found ${apiReplicas}`,
		);
	}
	return { ok: flags.length === 0, flags };
}

export function evaluateDecoders(
	first: readonly DecoderHealthEntry[],
	second?: readonly DecoderHealthEntry[],
): { ok: boolean; flags: string[]; quietChain: boolean } {
	const flags: string[] = [];
	const tailing = first.filter((d) => d.decoder !== "settle.sbtc.v1");
	const allUnhealthy =
		tailing.length > 0 && tailing.every((d) => d.status !== "healthy");
	const secondByName = new Map((second ?? []).map((d) => [d.decoder, d]));

	let quietChain = false;
	if (allUnhealthy && second) {
		const growing = tailing.some((d) => {
			const next = secondByName.get(d.decoder);
			if (
				!next ||
				d.tip_block_height == null ||
				d.checkpoint_block_height == null ||
				next.tip_block_height == null ||
				next.checkpoint_block_height == null
			) {
				return false;
			}
			const behind1 = d.tip_block_height - d.checkpoint_block_height;
			const behind2 = next.tip_block_height - next.checkpoint_block_height;
			return behind2 > behind1 + 2;
		});
		if (!growing) quietChain = true;
	}

	if (!quietChain) {
		for (const d of first) {
			if (d.decoder === "settle.sbtc.v1") {
				if (d.status !== "healthy") flags.push(`${d.decoder}: ${d.status}`);
				continue;
			}
			if (d.status !== "healthy" || (d.lag_seconds ?? 0) > 120) {
				flags.push(
					`${d.decoder}: status=${d.status} lag=${d.lag_seconds ?? "null"}s`,
				);
			}
		}
	}
	return { ok: flags.length === 0, flags, quietChain };
}

export function evaluateSupplyConservation(input: {
	pinnedHeight: number;
	chainAtTip: bigint;
	decodedNetAtH: bigint;
	rawNetAtH: bigint;
}): { ok: boolean; flags: string[] } {
	const flags: string[] = [];
	if (input.decodedNetAtH !== input.rawNetAtH) {
		flags.push(
			`sBTC decoded_net (${input.decodedNetAtH}) != raw_net (${input.rawNetAtH}) at H=${input.pinnedHeight} (delta=${input.decodedNetAtH - input.rawNetAtH})`,
		);
	}
	if (input.chainAtTip < input.decodedNetAtH) {
		flags.push(
			`sBTC chain@tip (${input.chainAtTip}) < decoded_net@H (${input.decodedNetAtH})`,
		);
	}
	return { ok: flags.length === 0, flags };
}

export function evaluateBillingReconcile(input: {
	gapRows: number;
	driftByAccountPrefix: Record<string, number>;
}): { ok: boolean; flags: string[] } {
	const flags: string[] = [];
	if (input.gapRows !== 0) {
		flags.push(`usage_ledger gap_rows=${input.gapRows} (expected 0)`);
	}
	for (const [prefix, drift] of Object.entries(input.driftByAccountPrefix)) {
		const expected = BASELINES.billingDriftBaseline[prefix] ?? 0;
		if (drift !== expected) {
			flags.push(`account ${prefix} drift=${drift} (expected ${expected})`);
		}
	}
	return { ok: flags.length === 0, flags };
}

export function evaluateUnusedLargeIndexes(
	entries: readonly UnusedIndexEntry[],
): { ok: boolean; flags: string[] } {
	const known = new Set(BASELINES.knownUnusedLargeIndexes);
	const flags: string[] = [];
	for (const entry of entries) {
		if (entry.bytes < BASELINES.unusedLargeIndexBytes) continue;
		if (known.has(entry.name)) continue;
		flags.push(`unused large index: ${entry.name} (${entry.size}, 0 scans)`);
	}
	return { ok: flags.length === 0, flags };
}

export function formatScorecard(
	date: string,
	results: readonly ProbeResult[],
): string {
	const icon: Record<ProbeStatus, string> = {
		pass: "✓",
		fail: "✗",
		na: "N/A",
		skip: "SKIP",
	};
	const lines = [`## Prod Smoke - ${date}`, ""];
	const allFlags: string[] = [];
	for (const r of results) {
		lines.push(`${r.phase.padEnd(14)} ${icon[r.status]} (${r.summary})`);
		if (r.flags?.length) allFlags.push(...r.flags);
	}
	if (allFlags.length > 0) {
		lines.push("", "Flags:");
		for (const f of allFlags) lines.push(`  - ${f}`);
	}
	return lines.join("\n");
}

async function runCmd(
	cmd: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
	const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
	const [stdout, stderr, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	return { code, stdout: stdout.trim(), stderr: stderr.trim() };
}

async function httpStatus(url: string, init?: RequestInit): Promise<number> {
	const res = await fetch(url, init);
	return res.status;
}

async function checkPublicApi(): Promise<ProbeResult> {
	const [indexDisc, ftUnauth, llms, subgraphsUnauth, playGone] =
		await Promise.all([
			httpStatus("https://api.secondlayer.tools/v1/index"),
			httpStatus("https://api.secondlayer.tools/v1/index/ft-transfers?limit=1"),
			httpStatus("https://www.secondlayer.tools/llms.txt"),
			httpStatus("https://api.secondlayer.tools/v1/subgraphs"),
			httpStatus("https://api.secondlayer.tools/v1/play", { method: "POST" }),
		]);
	const flags: string[] = [];
	if (indexDisc !== 200)
		flags.push(`/v1/index returned ${indexDisc}, expected 200`);
	if (ftUnauth !== 401)
		flags.push(
			`/v1/index/ft-transfers unauth returned ${ftUnauth}, expected 401`,
		);
	if (llms !== 200) flags.push(`/llms.txt returned ${llms}, expected 200`);
	if (subgraphsUnauth !== 401)
		flags.push(
			`/v1/subgraphs unauth returned ${subgraphsUnauth}, expected 401`,
		);
	if (playGone !== 404)
		flags.push(`POST /v1/play returned ${playGone}, expected 404`);
	return {
		phase: "Public API:",
		status: flags.length === 0 ? "pass" : "fail",
		summary: `index=${indexDisc} ft-unauth=${ftUnauth} llms=${llms} subgraphs=${subgraphsUnauth} play=${playGone}`,
		flags,
	};
}

const CORE_HOST = process.env.PROD_SMOKE_HOST || "core-server";
const CHAIN_PG_CONTAINER = "core-server-postgres-1";

const CHAIN_PSQL =
	'cd /opt/secondlayer/docker/prod; set -a; . ./.env >/dev/null 2>&1; set +a; psql "$SOURCE_DATABASE_URL"';

async function runFullSweep(apiOnly: boolean): Promise<ProbeResult[]> {
	const results: ProbeResult[] = [];
	if (apiOnly) {
		results.push({ phase: "Infra:", status: "skip", summary: "--api-only" });
		results.push({
			phase: "Data planes:",
			status: "skip",
			summary: "--api-only",
		});
		results.push(await checkPublicApi());
		results.push({
			phase: "Conservation:",
			status: "skip",
			summary: "--api-only",
		});
		results.push({ phase: "Billing:", status: "skip", summary: "--api-only" });
		results.push({
			phase: "Regressions:",
			status: "skip",
			summary: "--api-only",
		});
		return results;
	}

	const [
		psOut,
		chainOut,
		platOut,
		connOut,
		dbFatalOut,
		platFatalOut,
		unusedIdxOut,
	] = await Promise.all([
		runCmd([
			"ssh",
			CORE_HOST,
			"docker ps -a --format '{{.Names}} {{.Status}}'",
		]),
		runCmd([
			"ssh",
			CORE_HOST,
			`${CHAIN_PSQL} -tAc 'SELECT count(*), max(height) FROM blocks'`,
		]),
		runCmd([
			"ssh",
			CORE_HOST,
			"docker exec secondlayer-postgres-platform-1 psql -U secondlayer -d secondlayer_platform -tAc 'SELECT (SELECT count(*) FROM accounts), (SELECT count(*) FROM api_keys)'",
		]),
		runCmd([
			"ssh",
			CORE_HOST,
			`${CHAIN_PSQL} -tAc 'SELECT count(*) FROM pg_stat_activity'`,
		]),
		runCmd([
			"ssh",
			CORE_HOST,
			`docker logs ${CHAIN_PG_CONTAINER} --since 30m 2>&1 | grep -c FATAL || true`,
		]),
		runCmd([
			"ssh",
			CORE_HOST,
			"docker logs secondlayer-postgres-platform-1 --since 30m 2>&1 | grep -c FATAL || true",
		]),
		runCmd([
			"ssh",
			CORE_HOST,
			`${CHAIN_PSQL} -tAF'|' -c "SELECT indexrelname, pg_size_pretty(pg_relation_size(indexrelid)), pg_relation_size(indexrelid) FROM pg_stat_user_indexes WHERE idx_scan = 0 AND pg_relation_size(indexrelid) >= ${BASELINES.unusedLargeIndexBytes} ORDER BY pg_relation_size(indexrelid) DESC"`,
		]),
	]);
	const cEval = evaluateContainers(psOut.stdout.split("\n"));
	const [blockCount = 0, maxHeight = 0] = chainOut.stdout
		.split("|")
		.map(Number);
	const [accounts = 0, apiKeys = 0] = platOut.stdout.split("|").map(Number);
	const conns = Number(connOut.stdout || 0);
	const fatals =
		Number(dbFatalOut.stdout || 0) + Number(platFatalOut.stdout || 0);
	const unusedIndexes: UnusedIndexEntry[] = unusedIdxOut.stdout
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean)
		.map((line) => {
			const [name = "", size = "", bytesStr = "0"] = line.split("|");
			return { name, size, bytes: Number(bytesStr) };
		});
	const unusedIdxEval = evaluateUnusedLargeIndexes(unusedIndexes);
	const infraFlags = [...cEval.flags, ...unusedIdxEval.flags];
	if (blockCount < BASELINES.minBlocks)
		infraFlags.push(`blocks=${blockCount} < ${BASELINES.minBlocks}`);
	if (accounts < BASELINES.minAccounts)
		infraFlags.push(`accounts=${accounts} < ${BASELINES.minAccounts}`);
	if (apiKeys < BASELINES.minApiKeys)
		infraFlags.push(`api_keys=${apiKeys} < ${BASELINES.minApiKeys}`);
	if (conns > BASELINES.maxPgConnections)
		infraFlags.push(`pg conns=${conns} > ${BASELINES.maxPgConnections}`);
	if (fatals > 0) infraFlags.push(`FATALs in last 30m: ${fatals}`);
	results.push({
		phase: "Infra:",
		status: infraFlags.length === 0 ? "pass" : "fail",
		summary: `blocks=${blockCount} tip=${maxHeight} accounts=${accounts} keys=${apiKeys} conns=${conns} fatals=${fatals} unused_gt1g=${unusedIndexes.length}`,
		flags: infraFlags,
	});

	const decOut = await runCmd([
		"ssh",
		CORE_HOST,
		"docker exec secondlayer-decoder-1 curl -s localhost:3710/health",
	]);
	const decJson = JSON.parse(decOut.stdout || '{"decoders":[]}') as {
		decoders: DecoderHealthEntry[];
	};
	const decEval = evaluateDecoders(decJson.decoders);
	results.push({
		phase: "Data planes:",
		status: decEval.ok ? "pass" : "fail",
		summary: `decoders=${decJson.decoders.length}${decEval.quietChain ? " (quiet chain)" : ""}`,
		flags: decEval.flags,
	});

	results.push(await checkPublicApi());

	const pinnedH = Math.max(1, maxHeight - 50);
	const cid = BASELINES.sbtcTokenContract;
	const [addr, name] = cid.split(".");
	const apiContainer = (
		await runCmd([
			"ssh",
			CORE_HOST,
			"docker ps --format '{{.Names}}' | grep -m1 secondlayer-api",
		])
	).stdout;
	const chainSupplyOut = await runCmd([
		"ssh",
		CORE_HOST,
		`docker exec ${apiContainer} sh -c 'curl -s -m 25 -X POST "$STACKS_NODE_RPC_URL/v2/contracts/call-read/${addr}/${name}/get-total-supply" -H "Content-Type: application/json" -d "{\\"sender\\":\\"${addr}\\",\\"arguments\\":[]}"'`,
	]);
	const supplyHex = (
		JSON.parse(chainSupplyOut.stdout || '{"result":"0x070100"}') as {
			result: string;
		}
	).result;
	const chainAtTip = BigInt(`0x${supplyHex.slice(6)}`);
	const netSql = `SELECT (SELECT coalesce(sum(amount::numeric),0) FROM decoded_events WHERE event_type='ft_mint' AND contract_id='${cid}' AND canonical AND block_height <= ${pinnedH}) - (SELECT coalesce(sum(amount::numeric),0) FROM decoded_events WHERE event_type='ft_burn' AND contract_id='${cid}' AND canonical AND block_height <= ${pinnedH}), (WITH d AS (SELECT DISTINCT e.block_height,e.tx_id,e.event_index,e.type,(e.data->>'amount')::numeric amt FROM events e JOIN blocks b ON b.height=e.block_height WHERE b.canonical AND e.block_height <= ${pinnedH} AND e.data->>'asset_identifier' IN ('${cid}::sbtc-token','${cid}::sbtc-token-locked') AND e.type IN ('ft_mint_event','ft_burn_event')) SELECT coalesce(sum(amt) FILTER (WHERE type='ft_mint_event'),0)-coalesce(sum(amt) FILTER (WHERE type='ft_burn_event'),0) FROM d);`;
	const netOut = await runCmd([
		"ssh",
		CORE_HOST,
		`${CHAIN_PSQL} -tAF'|' -c "${netSql}"`,
	]);
	const [decodedStr = "0", rawStr = "0"] = netOut.stdout.split("|");
	const consEval = evaluateSupplyConservation({
		pinnedHeight: pinnedH,
		chainAtTip,
		decodedNetAtH: BigInt(decodedStr),
		rawNetAtH: BigInt(rawStr),
	});
	results.push({
		phase: "Conservation:",
		status: consEval.ok ? "pass" : "fail",
		summary: `sBTC H=${pinnedH} decoded=${decodedStr} raw=${rawStr} chain@tip=${chainAtTip}`,
		flags: consEval.flags,
	});

	const billingSql =
		"SELECT 'gap_rows', count(*) FROM usage_ledger WHERE debited AND debited_usd_micros = 0 AND usd_micros <> 0; WITH l AS (SELECT account_id, sum(debited_usd_micros) net FROM usage_ledger GROUP BY 1) SELECT 'drift', left(c.account_id::text,8), c.balance_usd_micros + coalesce(l.net,0) FROM account_credits c LEFT JOIN l USING (account_id) WHERE c.balance_usd_micros + coalesce(l.net,0) <> 0;";
	const billOut = await runCmd([
		"ssh",
		CORE_HOST,
		`docker exec secondlayer-postgres-platform-1 psql -U secondlayer -d secondlayer_platform -tA -c "${billingSql}"`,
	]);
	let gapRows = 0;
	const driftByAccountPrefix: Record<string, number> = {};
	for (const line of billOut.stdout.split("\n")) {
		const parts = line.split("|");
		if (parts[0] === "gap_rows") gapRows = Number(parts[1] || 0);
		if (parts[0] === "drift" && parts[1])
			driftByAccountPrefix[parts[1]] = Number(parts[2] || 0);
	}
	const billEval = evaluateBillingReconcile({ gapRows, driftByAccountPrefix });
	results.push({
		phase: "Billing:",
		status: billEval.ok ? "pass" : "fail",
		summary: `gap_rows=${gapRows} drift_accounts=${Object.keys(driftByAccountPrefix).length}`,
		flags: billEval.flags,
	});

	const reorgSql =
		"SELECT coalesce(sum(greatest(d.cnt - coalesce(r.cnt,0),0)),0) FROM (SELECT de.block_height, de.tx_id, count(*) cnt FROM (SELECT DISTINCT generate_series(fork_point_height, orphaned_to_height) h FROM chain_reorgs) cr CROSS JOIN LATERAL (SELECT block_height, tx_id FROM decoded_events WHERE block_height = cr.h) de GROUP BY 1,2) d LEFT JOIN LATERAL (SELECT count(*) cnt FROM events e WHERE e.block_height=d.block_height AND e.tx_id=d.tx_id AND e.type IN ('stx_transfer_event','stx_mint_event','stx_burn_event','stx_lock_event','ft_transfer_event','ft_mint_event','ft_burn_event','nft_transfer_event','nft_mint_event','nft_burn_event','smart_contract_event','contract_event')) r ON true;";
	const reorgOut = await runCmd([
		"ssh",
		CORE_HOST,
		`${CHAIN_PSQL} -tA -c "${reorgSql}"`,
	]);
	const staleExcess = Number(reorgOut.stdout || 0);
	results.push({
		phase: "Regressions:",
		status: staleExcess === 0 ? "pass" : "fail",
		summary: `reorg_stale_excess=${staleExcess}`,
		flags:
			staleExcess === 0
				? []
				: [`reorg stale_excess=${staleExcess} (expected 0)`],
	});

	return results;
}

if (import.meta.main) {
	const apiOnly = process.argv.includes("--api-only");
	const results = await runFullSweep(apiOnly);
	console.log(formatScorecard(new Date().toISOString().slice(0, 10), results));
	process.exit(results.some((r) => r.status === "fail") ? 1 : 0);
}
