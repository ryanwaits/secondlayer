#!/usr/bin/env bun
/**
 * Publish `status.json` — the archive's operational truth.
 *
 * Every other object in the tree is immutable and signed, which makes them
 * durable but silent: a consumer holding a valid manifest cannot tell whether
 * it is current or the last thing published before an incident. This is the one
 * object allowed to say something unflattering, so it is derived from measured
 * state and never from an assertion by the publisher.
 *
 * Cache-short by design (`max-age=60`): a stale status object is worse than no
 * status object, because it launders an outage into apparent health.
 *
 * Usage:
 *   bun run packages/indexer/src/archive/publish-status.ts           # dry-run
 *   bun run packages/indexer/src/archive/publish-status.ts --apply
 */
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { committedHeight } from "@secondlayer/shared";
import {
	type ArchiveStatus,
	deriveArchiveStatus,
} from "@secondlayer/shared/archive/status";
import { closeDbOrTimeout, getSourceDb } from "@secondlayer/shared/db";
import { resolveChainTip } from "@secondlayer/shared/db/queries/integrity";
import { signStreamsBulkManifest } from "@secondlayer/shared/streams-bulk-manifest";
import { FT_TRANSFER_DECODER_NAME } from "../decode/storage.ts";
import {
	createStreamsBulkS3Client,
	getJsonObject,
	getStreamsBulkR2ConfigFromEnv,
} from "../streams-bulk/upload.ts";
import { resolveFinalizedBound } from "./canonical-audit.ts";
import type { CanonicalLatestPointer } from "./promote-snapshot.ts";
import { mirrorToPublicArchive } from "./public-mirror.ts";
import { CANONICAL_ARCHIVE_PREFIX } from "./upload-snapshot.ts";

export async function readLatestAudit(): Promise<{
	complete: boolean;
	checkedAt: string;
} | null> {
	// Default matches where `canonical-audit-alert.sh` writes: inside the
	// archive volume, which is the only host path mounted into this container.
	const dir = process.env.CANONICAL_AUDIT_REPORT_DIR ?? "/data/archive/audits";
	const { readdir, readFile } = await import("node:fs/promises");
	const files = await readdir(dir).catch(() => [] as string[]);
	const newest = files
		.filter((f) => f.startsWith("canonical-audit-") && f.endsWith(".json"))
		.sort()
		.at(-1);
	// No audit report readable — reported as `audit: null` rather than
	// assumed passing.
	if (!newest) return null;
	try {
		const report = JSON.parse(await readFile(`${dir}/${newest}`, "utf8")) as {
			continuity?: { complete?: boolean };
			generated_at?: string;
		};
		return {
			complete: report.continuity?.complete === true,
			checkedAt: report.generated_at ?? reportTime(newest),
		};
	} catch {
		return { complete: false, checkedAt: reportTime(newest) };
	}
}

function reportTime(file: string): string {
	const m = file.match(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/);
	return m
		? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`
		: new Date().toISOString();
}

export async function buildStatus(): Promise<ArchiveStatus> {
	const config = getStreamsBulkR2ConfigFromEnv();
	const client = createStreamsBulkS3Client(config);
	const pointer = await getJsonObject<CanonicalLatestPointer>({
		client,
		bucket: config.bucket,
		key: `${CANONICAL_ARCHIVE_PREFIX}/latest.json`,
	});

	let sourceTipHeight: number | null = null;
	let finalizedHeight: number | null = null;
	let decoderHead: number | null = null;
	try {
		const db = getSourceDb();
		const bound = await resolveFinalizedBound(db);
		finalizedHeight = bound.toBlock;
		sourceTipHeight = await resolveChainTip(db, "canonical");
		// Isolated: a missing checkpoint must not flip the archive to
		// source-unavailable. The field is informational; state stays archive-derived.
		decoderHead = await readDecoderHead(db);
	} catch {
		sourceTipHeight = null;
		finalizedHeight = null;
		decoderHead = null;
	}

	return deriveArchiveStatus({
		network: process.env.STACKS_NETWORK ?? "mainnet",
		snapshotDigest: pointer?.snapshot_digest ?? null,
		coverageToBlock: pointer?.coverage?.to_block ?? null,
		promotedAt: pointer?.promoted_at ?? null,
		signingKeyId: pointer?.key_id ?? null,
		sourceTipHeight,
		finalizedHeight,
		decoderHead,
		audit: await readLatestAudit(),
		now: new Date(),
	});
}

async function readDecoderHead(
	db: ReturnType<typeof getSourceDb>,
): Promise<number | null> {
	try {
		const checkpoint = await db
			.selectFrom("decoder_checkpoints")
			.select("last_cursor")
			.where("decoder_name", "=", FT_TRANSFER_DECODER_NAME)
			.executeTakeFirst();
		return committedHeight(checkpoint?.last_cursor ?? null);
	} catch {
		return null;
	}
}

async function main(): Promise<void> {
	const apply = process.argv.includes("--apply");
	let status = await buildStatus();

	const privateKey = process.env.STREAMS_SIGNING_PRIVATE_KEY;
	if (privateKey) {
		status = signStreamsBulkManifest(
			status as unknown as Record<string, unknown>,
			privateKey,
		) as unknown as ArchiveStatus;
	}

	console.log(JSON.stringify(status, null, 2));

	if (!apply) {
		console.error("\n(dry-run — pass --apply to publish)");
		// Bounded: a hung shutdown must not stop this one-shot script from
		// exiting once its actual work is already done and printed.
		await closeDbOrTimeout();
		process.exit(0);
	}

	const config = getStreamsBulkR2ConfigFromEnv();
	const client = createStreamsBulkS3Client(config);
	await client.send(
		new PutObjectCommand({
			Bucket: config.bucket,
			Key: `${CANONICAL_ARCHIVE_PREFIX}/status.json`,
			Body: `${JSON.stringify(status, null, 2)}\n`,
			ContentType: "application/json; charset=utf-8",
			CacheControl: "public, max-age=60",
		}),
	);
	console.error(
		`\nPublished status (${status.state}) to ${CANONICAL_ARCHIVE_PREFIX}/status.json`,
	);

	// The served tree is a separate surface from the bucket. Publishing to one
	// and not the other is how `status.json` came to 404 publicly while the
	// hourly refresh reported success.
	const mirrored = await mirrorToPublicArchive({
		name: "status.json",
		value: status,
	});
	if (mirrored) console.error(`Mirrored status to ${mirrored}`);

	await closeDbOrTimeout();
	process.exit(0);
}

if (import.meta.main) {
	main().catch(async (err) => {
		console.error(
			"publish-status failed:",
			err instanceof Error ? err.message : err,
		);
		await closeDbOrTimeout().catch(() => {});
		process.exit(1);
	});
}
