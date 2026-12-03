"use client";

import { AmountPicker } from "@/components/amount-picker";
import {
	ARCHIVE_EVENTS_PARTITION_USD,
	ARCHIVE_PARTITION_USD,
	CREDIT_PACKS_USD,
	TOPUP_MAX_USD,
	TOPUP_MIN_USD,
	usd,
} from "@/lib/prices";
import { PUBLIC_API_URL } from "@/lib/public-api";
import Link from "next/link";
import { useState } from "react";

const PACKS = CREDIT_PACKS_USD;
const PACK_OPTIONS = PACKS.map((p) => ({ value: String(p), label: `$${p}` }));

export function ArchiveCredits() {
	const [amount, setAmount] = useState<number>(25);
	const [email, setEmail] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const isPack = (PACKS as readonly number[]).includes(amount);
	const blockTxPartitions = isPack
		? Math.floor(amount / ARCHIVE_PARTITION_USD)
		: null;
	const eventPartitions = isPack
		? Math.floor(amount / ARCHIVE_EVENTS_PARTITION_USD)
		: null;

	async function checkout() {
		setBusy(true);
		setError(null);
		try {
			const res = await fetch(`${PUBLIC_API_URL}/api/public/credits/checkout`, {
				method: "POST",
				credentials: "omit",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ email, amount }),
			});
			const data = (await res.json()) as { url?: string; error?: string };
			if (!res.ok || !data.url)
				throw new Error(data.error ?? "Checkout failed");
			window.location.assign(data.url);
		} catch (e) {
			setError(e instanceof Error ? e.message : "Checkout failed");
			setBusy(false);
		}
	}

	return (
		<div className="panel">
			<div className="panel-head">
				<span>Add credits</span>
			</div>
			<div className="panel-body">
				<form
					onSubmit={(e) => {
						e.preventDefault();
						if (isPack) void checkout();
					}}
				>
					<div className="pick">
						<span className="lab" id="archive-pack">
							Pack
						</span>
						<AmountPicker
							name="pack"
							labelledBy="archive-pack"
							options={PACK_OPTIONS}
							value={String(amount)}
							onChange={(v) => setAmount(Number(v))}
						/>
					</div>

					<label className="field">
						<span className="lab">Amount</span>
						<span className="amount">
							<span aria-hidden="true">$</span>
							<input
								type="number"
								inputMode="numeric"
								min={1}
								step={1}
								value={Number.isNaN(amount) ? "" : amount}
								onChange={(e) => setAmount(e.target.valueAsNumber)}
							/>
						</span>
					</label>

					<fieldset>
						<legend>Buys about</legend>
						<div className="buys" aria-live="polite">
							<div>
								<span>block or transaction partitions</span>
								<span>{blockTxPartitions ?? "n/a"}</span>
							</div>
							<div>
								<span>event partitions</span>
								<span>{eventPartitions ?? "n/a"}</span>
							</div>
						</div>
					</fieldset>

					<label className="field">
						<span className="lab">Email</span>
						<input
							type="email"
							required
							autoComplete="email"
							placeholder="you@example.com"
							value={email}
							onChange={(e) => setEmail(e.target.value)}
						/>
					</label>

					<div className="act">
						<button
							type="submit"
							className="btn btn-pri"
							disabled={busy || !isPack}
						>
							{busy
								? "Opening Stripe…"
								: isPack
									? `Continue to Stripe · $${amount}`
									: "Pick a pack to continue"}
						</button>
					</div>
					{!isPack ? (
						<p className="note">
							Packs are ${PACKS.join(" / $")}. Signed in, any whole-dollar
							amount from {usd(TOPUP_MIN_USD)} to $
							{TOPUP_MAX_USD.toLocaleString("en-US")} is on{" "}
							<Link href="/account/credits">your credits page</Link>.
						</p>
					) : (
						<p className="note">
							Credits attach to this email. The CLI picks them up on the next
							metered run.
						</p>
					)}
					{error ? <p className="err">{error}</p> : null}
				</form>
			</div>
		</div>
	);
}
