"use client";

import { type ReactNode, useState } from "react";
import { BlockChecker } from "./block-checker";
import { StateInspector } from "./state-inspector";

type Mode = { kind: "check"; height?: number } | { kind: "inspect" };

export function VerifyTry({ keyless }: { keyless: ReactNode }) {
	const [mode, setMode] = useState<Mode>({ kind: "check" });
	return (
		<>
			<div className="tabbar verify-modes" role="tablist">
				<button
					type="button"
					role="tab"
					aria-selected={mode.kind === "check"}
					onClick={() => setMode({ kind: "check" })}
				>
					Check a block
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={mode.kind === "inspect"}
					onClick={() => setMode({ kind: "inspect" })}
				>
					Inspect what changed
				</button>
			</div>
			<div hidden={mode.kind !== "check"}>
				<BlockChecker
					key={mode.kind === "check" ? (mode.height ?? "default") : "default"}
					initialRef={
						mode.kind === "check" && mode.height
							? String(mode.height)
							: undefined
					}
					autoCheck={mode.kind === "check" && mode.height !== undefined}
				/>
			</div>
			<div hidden={mode.kind !== "inspect"}>
				<StateInspector
					keyless={keyless}
					onCheck={(height) => setMode({ kind: "check", height })}
				/>
			</div>
		</>
	);
}
