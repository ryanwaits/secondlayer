"use client";

import { notify } from "@/components/toast/notify";
import {
	type BalanceAlerts,
	type Billing,
	ensureAlerts,
	formatDate,
	refreshAlerts,
	refreshBilling,
	updateAlerts,
	updateRefill,
	useAccountData,
} from "@/lib/account-data";
import { dollars, parseCapInput } from "@/lib/billing-view";
import { CREDIT_PACKS_USD } from "@/lib/prices";
import {
	REFILL_DEFAULT,
	type RefillSetting,
	parseRefillBelow,
	refillBelowError,
	refillSetting,
	refillSummary,
	withRefillPack,
} from "@/lib/refill";
import { useSave } from "@/lib/save-state";
import { useEffect, useId, useState } from "react";

const DEFAULT_ALERTS: BalanceAlerts = { notify7d: true, notify2d: true };

function AlertSwitch({
	id,
	checked,
	disabled,
	onChange,
	title,
	sub,
}: {
	id: string;
	checked: boolean;
	disabled: boolean;
	onChange: () => void;
	title: string;
	sub: string;
}) {
	return (
		<div className="bl-set-row">
			<label htmlFor={id}>
				<span className="t">{title}</span>
				<span className="s">{sub}</span>
			</label>
			<span className="bl-switch-slot">
				<span className="use-switch">
					<input
						type="checkbox"
						id={id}
						checked={checked}
						disabled={disabled}
						onChange={onChange}
					/>
					<span />
				</span>
			</span>
		</div>
	);
}

/** What the limit box keeps of what was typed: digits only, so a stray letter
 *  can never read as "empty" and clear the limit. */
export function limitDigits(raw: string): string {
	return raw.replace(/\D/g, "");
}

export function MonthlyLimitRow({
	capUsd,
	onCapChange,
	spentUsd,
}: {
	capUsd: number | null;
	onCapChange: (next: number | null) => void;
	spentUsd: number;
}) {
	const id = useId();
	const [draft, setDraft] = useState<string | null>(null);

	function commit() {
		const typed = draft;
		setDraft(null);
		if (typed === null) return;
		const next = parseCapInput(typed);
		if (next !== capUsd) onCapChange(next);
	}

	return (
		<div className="bl-set-row">
			<label htmlFor={id}>
				<span className="t">Monthly limit</span>
				<span className="s">
					{capUsd == null
						? "None set. Your balance is the only ceiling."
						: `Everything pauses past $${capUsd.toLocaleString("en-US")} in a month, webhooks included. ${dollars(spentUsd)} so far this month.`}
				</span>
			</label>
			<label className="bl-field">
				$
				<input
					id={id}
					type="text"
					inputMode="numeric"
					autoComplete="off"
					placeholder="No limit"
					value={draft ?? capUsd ?? ""}
					onChange={(e) => setDraft(limitDigits(e.target.value))}
					onBlur={commit}
					onKeyDown={(e) => {
						if (e.key === "Enter") {
							e.preventDefault();
							commit();
						}
					}}
				/>
			</label>
		</div>
	);
}

function AutoRefill({ billing }: { billing: Billing | null }) {
	const save = useSave<RefillSetting | null>((next) =>
		updateRefill(next).then(
			() => true,
			(err: Error) => {
				notify.fail("Couldn't save auto-refill", { desc: err.message });
				return null;
			},
		),
	);
	const belowId = useId();
	const packId = useId();
	const [draft, setDraft] = useState<string | null>(null);
	const stored = refillSetting(billing?.refill);
	const setting = save.pending !== undefined ? save.pending : stored;
	const cardOnFile = billing?.cardOnFile ?? false;
	const lastAt = billing?.refill?.lastAt ?? null;

	async function apply(next: RefillSetting | null) {
		const outcome = await save.run(next);
		if (outcome === "stale") return;
		if (outcome === "failed") {
			refreshBilling();
			return;
		}
		notify.done(
			next
				? `Auto-refill buys $${next.packUsd} under $${next.belowUsd}`
				: "Auto-refill off",
			{ quick: true },
		);
	}

	function commitBelow() {
		const typed = draft;
		setDraft(null);
		if (typed === null || !setting) return;
		const belowUsd = parseRefillBelow(typed);
		const problem = refillBelowError(belowUsd, setting.packUsd);
		if (problem || belowUsd === null) {
			notify.fail("Couldn't save auto-refill", { desc: problem ?? undefined });
			return;
		}
		if (belowUsd !== setting.belowUsd) apply({ ...setting, belowUsd });
	}

	return (
		<>
			<AlertSwitch
				id="al-refill"
				checked={setting !== null}
				disabled={billing === null || (!cardOnFile && setting === null)}
				onChange={() => apply(setting ? null : REFILL_DEFAULT)}
				title="Auto-refill"
				sub={
					setting && lastAt
						? `${refillSummary(setting, cardOnFile)} Last refill ${formatDate(lastAt)}.`
						: refillSummary(setting, cardOnFile)
				}
			/>
			{setting ? (
				<>
					<div className="bl-set-row">
						<label htmlFor={belowId}>
							<span className="t">Refill below</span>
							<span className="s">At most the pack it buys</span>
						</label>
						<label className="bl-field">
							$
							<input
								id={belowId}
								type="text"
								inputMode="numeric"
								autoComplete="off"
								value={draft ?? setting.belowUsd}
								onChange={(e) => setDraft(e.target.value.replace(/\D/g, ""))}
								onBlur={commitBelow}
								onKeyDown={(e) => {
									if (e.key === "Enter") {
										e.preventDefault();
										commitBelow();
									}
								}}
							/>
						</label>
					</div>
					<div className="bl-set-row">
						<label htmlFor={packId}>
							<span className="t">Refill amount</span>
							<span className="s">
								Charged to the card from your last top-up
							</span>
						</label>
						<label className="bl-field">
							<select
								id={packId}
								value={setting.packUsd}
								onChange={(e) =>
									apply(withRefillPack(setting, Number(e.target.value)))
								}
							>
								{CREDIT_PACKS_USD.map((usd) => (
									<option key={usd} value={usd}>
										${usd}
									</option>
								))}
							</select>
						</label>
					</div>
				</>
			) : null}
		</>
	);
}

const ALERT_LABEL: Record<keyof BalanceAlerts, string> = {
	notify7d: "Email me at 7 days left",
	notify2d: "Email me at 2 days left",
};

/** One balance email's switch. Optimistic: it flips at once, then goes back
 *  with a toast if the write fails. Each switch saves on its own, so one
 *  failing never undoes the other. */
function AlertRow({
	alertKey,
	id,
	sub,
	alerts,
}: {
	alertKey: keyof BalanceAlerts;
	id: string;
	sub: string;
	alerts: BalanceAlerts | null;
}) {
	const save = useSave<boolean>((on) => updateAlerts({ [alertKey]: on }));
	const checked = save.pending ?? (alerts ?? DEFAULT_ALERTS)[alertKey];

	async function set(next: boolean) {
		const outcome = await save.run(next);
		if (outcome === "stale") return;
		if (outcome === "failed") {
			refreshAlerts();
			notify.fail("Couldn't save that alert", { retry: () => set(next) });
			return;
		}
		notify.done(`${ALERT_LABEL[alertKey]} ${next ? "on" : "off"}`, {
			quick: true,
		});
	}

	return (
		<AlertSwitch
			id={id}
			checked={checked}
			disabled={alerts === null}
			onChange={() => set(!checked)}
			title={ALERT_LABEL[alertKey]}
			sub={sub}
		/>
	);
}

export function LimitsAndEmails({
	billing,
	capUsd,
	onCapChange,
	spentUsd,
}: {
	billing: Billing | null;
	capUsd: number | null;
	onCapChange: (next: number | null) => void;
	spentUsd: number;
}) {
	const { alerts } = useAccountData();
	useEffect(() => {
		ensureAlerts();
	}, []);

	return (
		<section className="dash-panel bl-panel" aria-label="Limits and emails">
			<span className="dash-label">Limits and emails</span>
			<div className="bl-settings">
				<MonthlyLimitRow
					capUsd={capUsd}
					onCapChange={onCapChange}
					spentUsd={spentUsd}
				/>
				<AutoRefill billing={billing} />
				<AlertRow
					id="al-7"
					alertKey="notify7d"
					alerts={alerts}
					sub="Based on the last 24 hours of spend"
				/>
				<AlertRow
					id="al-2"
					alertKey="notify2d"
					alerts={alerts}
					sub="And again if the service stops"
				/>
			</div>
		</section>
	);
}
