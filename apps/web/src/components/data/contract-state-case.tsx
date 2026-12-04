import { ButtonLink, Eyebrow } from "@/components/site";
import {
	CASE_BLOCK,
	CASE_CALLS,
	CASE_DATE,
	CASE_OUTER,
	CASE_OUTFLOWS,
	CASE_POOL_WRITE,
	CASE_PREVIOUS_BLOCK,
	CASE_TX,
	WATCH_PROMPT,
} from "@/lib/contract-state-case";
import type { DataTopic } from "@/lib/data-topics";
import {
	contractName,
	sentAsAnother,
	shortPrincipal,
} from "@/lib/state-inspect";
import Link from "next/link";
import { CopyPromptButton } from "./copy-prompt-button";

const height = (n: number) => n.toLocaleString("en-US");

export function ContractStateCase({ topic }: { topic: DataTopic }) {
	return (
		<div className="live">
			<div className="live-head">
				<Eyebrow noun={topic.eyebrow} />
				<h1>{topic.title}</h1>
				<p className="lede">{topic.liveLede}</p>
				<div className="btns">
					<CopyPromptButton
						prompt={WATCH_PROMPT}
						label="Copy prompt to watch this contract"
					/>
					<ButtonLink href="/pricing#plans" variant="secondary">
						Contract state plan
					</ButtonLink>
				</div>
			</div>

			<div className="cs-case">
				<div className="cs-part">
					<h2 className="cs-h">The transaction</h2>
					<p className="cs-sub">
						Block {height(CASE_BLOCK)}, {CASE_DATE}.{" "}
						<span title={CASE_TX}>
							{CASE_TX.slice(0, 10)}…{CASE_TX.slice(-4)}
						</span>
					</p>
					<div className="live-table">
						<table>
							<tbody>
								<tr>
									<td>Call</td>
									<td title={CASE_OUTER.contract}>
										{contractName(CASE_OUTER.contract)}::{CASE_OUTER.function}
									</td>
								</tr>
								<tr>
									<td>Signed by</td>
									<td title={CASE_OUTER.signer}>
										{shortPrincipal(CASE_OUTER.signer)}
									</td>
								</tr>
								<tr>
									<td>Result</td>
									<td className="cs-mono">{CASE_OUTER.result}</td>
								</tr>
							</tbody>
						</table>
					</div>
				</div>

				<div className="cs-part">
					<h2 className="cs-h">What ran inside it</h2>
					<p className="cs-sub">
						Four transfers out of the vault, called by a token contract the
						signer deployed.
					</p>
					<div className="live-table">
						<table>
							<thead>
								<tr>
									<th className="num">#</th>
									<th>Call</th>
									<th>Sender</th>
									<th>Caller</th>
								</tr>
							</thead>
							<tbody>
								{CASE_CALLS.map((call) => (
									<tr
										key={call.eventIndex}
										className={sentAsAnother(call) ? "cs-flag" : undefined}
									>
										<td className="num">{call.eventIndex}</td>
										<td title={call.contract}>
											{contractName(call.contract)}::{call.function}
										</td>
										<td title={call.sender}>{contractName(call.sender)}</td>
										<td title={call.caller}>{contractName(call.caller)}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</div>

				<div className="cs-part">
					<h2 className="cs-h">What changed</h2>
					<p className="cs-sub">
						{CASE_POOL_WRITE.map} for pool {CASE_POOL_WRITE.poolId} in{" "}
						{contractName(CASE_POOL_WRITE.contract)}.
					</p>
					<div className="live-table">
						<table>
							<thead>
								<tr>
									<th>Field</th>
									<th className="num">Block {height(CASE_PREVIOUS_BLOCK)}</th>
									<th className="num">Block {height(CASE_BLOCK)}</th>
								</tr>
							</thead>
							<tbody>
								{CASE_POOL_WRITE.fields.map((field) => (
									<tr key={field.name}>
										<td>{field.name}</td>
										<td className="num">{field.before}</td>
										<td className="num">{field.after}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</div>

				<div className="cs-part">
					<h2 className="cs-h">What left the vault</h2>
					<p className="cs-sub">
						Five token transfers to the signer, in base units.
					</p>
					<div className="live-table">
						<table>
							<thead>
								<tr>
									<th>Token</th>
									<th className="num">Amount</th>
								</tr>
							</thead>
							<tbody>
								{CASE_OUTFLOWS.map((row) => (
									<tr key={row.token}>
										<td>{row.token}</td>
										<td className="num">{row.amount}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</div>
			</div>

			<p className="live-sub">
				Every row is an Index read, and the block's writes check against
				Bitcoin.{" "}
				<Link className="more" href="/docs/verification#check-a-block">
					Check the block →
				</Link>
			</p>
		</div>
	);
}
