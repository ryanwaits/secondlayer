import { type LoadedArchive, SecondLayer } from "@secondlayer/sdk";
import type { Command } from "commander";
import { resolveArchiveOpsUrl } from "../lib/http.ts";
import { formatKeyValue, output, printError } from "../lib/output.ts";
import { attachBootstrapCommand } from "./bootstrap.ts";
import { attachRepairCommand } from "./repair.ts";
import { attachVerifyCommand } from "./verify.ts";

type ArchiveOps = {
	latest(against?: string): Promise<LoadedArchive>;
};

export type ArchiveCommandDeps = {
	archive?: () => ArchiveOps;
};

function defaultArchive(): ArchiveOps {
	return new SecondLayer({ archiveOpsUrl: resolveArchiveOpsUrl() }).archive;
}

export async function runLatest(
	opts: { against?: string; json?: boolean },
	deps: ArchiveCommandDeps = {},
): Promise<void> {
	const archive = (deps.archive ?? defaultArchive)();
	const loaded = await archive.latest(opts.against);
	const coverage = loaded.manifest.coverage;
	const fromBlock = coverage?.from_block ?? "unknown";
	const toBlock = coverage?.to_block ?? "unknown";
	const publishedAt =
		typeof loaded.manifest.published_at === "string"
			? loaded.manifest.published_at
			: undefined;
	const digest =
		typeof loaded.manifest.digest === "string"
			? loaded.manifest.digest
			: typeof loaded.manifest.sha256 === "string"
				? loaded.manifest.sha256
				: undefined;

	const data = {
		origin: loaded.origin,
		coverage: { from_block: fromBlock, to_block: toBlock },
		signature_verified: loaded.signature.verified,
		...(publishedAt ? { published_at: publishedAt } : {}),
		...(digest ? { digest } : {}),
	};

	output({
		json: opts.json,
		data,
		human: () => {
			const pairs: [string, string][] = [
				["Origin", loaded.origin],
				["Coverage", `${fromBlock}-${toBlock}`],
				["Signature", loaded.signature.verified ? "verified" : "unverified"],
			];
			if (publishedAt) pairs.push(["Published", publishedAt]);
			if (digest) pairs.push(["Digest", digest]);
			console.error(formatKeyValue(pairs));
		},
	});
}

export function registerArchiveCommand(program: Command): void {
	const archive = program
		.command("archive")
		.description("Verified chain history: bootstrap, verify, repair");

	attachVerifyCommand(
		archive
			.command("verify")
			.description(
				"Compare local chain data against a signed archive (read-only; nothing is uploaded)",
			),
	);
	attachRepairCommand(
		archive
			.command("repair")
			.description(
				"Replace local chain data that diverges from a signed archive (dry-run by default)",
			),
	);
	attachBootstrapCommand(
		archive
			.command("bootstrap")
			.description(
				"Restore chain history from a verified archive instead of syncing from genesis",
			),
	);

	archive
		.command("latest")
		.description("Show the official archive tip (coverage, origin, signature)")
		.option(
			"--against <url>",
			"Override latest.json URL (default official tree)",
		)
		.option("--json", "Output as JSON")
		.action(async (opts: { against?: string; json?: boolean }) => {
			try {
				await runLatest(opts);
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				printError(message);
				process.exit(1);
			}
		});
}
