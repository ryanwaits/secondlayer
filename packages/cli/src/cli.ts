#!/usr/bin/env node
import { program } from "commander";
import pkg from "../package.json" with { type: "json" };
import {
	registerArchiveCommand,
	registerBackupCommand,
	registerBootstrapCommand,
	registerCodegenCommand,
	registerConfigCommand,
	registerContextCommand,
	registerCreditsCommand,
	registerDevnetCommand,
	registerDoctorCommand,
	registerIndexCommand,
	registerInitCommand,
	registerKeysCommand,
	registerLoginCommand,
	registerLogoutCommand,
	registerObserverCommand,
	registerRepairCommand,
	registerRestoreCommand,
	registerStatusCommand,
	registerStreamsCommand,
	registerSubgraphsCommand,
	registerVerifyCommand,
	registerWebhooksCommand,
	registerWhoamiCommand,
} from "./commands/index.ts";
import { error, writeData } from "./lib/output.ts";
import { applyApiKeyFlag } from "./lib/resolve-auth.ts";

const { version } = pkg;

program
	.name("secondlayer")
	.alias("sl")
	.description(
		"Secondlayer CLI — Stacks Index, Streams, Subgraphs, Webhooks, and Archive",
	)
	.version(version)
	.option("--network <network>", "Override network (mainnet, testnet, devnet)")
	.option(
		"--api-key <key>",
		"Credential for this invocation: INSTANCE_TOKEN (hex) for the instance, or sk-sl_* for hosted/archive. Prefer env. A flag lands in shell history and ps",
	)
	.option("--api-url <url>", "API endpoint (overrides SECONDLAYER_API_URL)")
	.showSuggestionAfterError(true)
	.showHelpAfterError("(run `secondlayer --help` to see available commands)");

// Funnel global flags into the env vars the auth/network layers already read,
// so a flag transparently takes precedence over its env var for every command.
// `--api-key` shape-routes: hex → INSTANCE_TOKEN, sk-sl_*/ss-sl_* → hosted key.
program.hook("preAction", (thisCommand) => {
	const { network, apiKey, apiUrl } = thisCommand.opts();
	if (network) process.env.STACKS_NETWORK = network;
	if (apiKey) applyApiKeyFlag(apiKey);
	if (apiUrl) {
		process.env.SECONDLAYER_API_URL = apiUrl;
	}
});

program.addHelpText(
	"after",
	`
Quickstart:
  $ secondlayer subgraphs create my-watcher --from-contract SP....my-contract
  $ secondlayer subgraphs deploy subgraphs/my-watcher.ts

Hosted (api.secondlayer.tools):
  $ export SECONDLAYER_API_KEY=sk-sl_...   # or: secondlayer login
  $ secondlayer index ft-transfers --limit 5

Self-host:
  $ secondlayer init --network mainnet
  $ docker compose up -d
  $ secondlayer bootstrap --against <manifest>
`,
);

program.commandsGroup("Getting started:");
registerInitCommand(program);
registerBootstrapCommand(program);
registerObserverCommand(program);
registerLoginCommand(program);
registerLogoutCommand(program);
registerWhoamiCommand(program);
registerKeysCommand(program);

program.commandsGroup("Your data:");
registerSubgraphsCommand(program);
registerWebhooksCommand(program);
registerStreamsCommand(program);
registerIndexCommand(program);

program.commandsGroup("Project & codegen:");
registerCodegenCommand(program);

program.commandsGroup("Local development:");
registerDevnetCommand(program);

program.commandsGroup("Diagnostics:");
registerStatusCommand(program);
registerDoctorCommand(program);
registerConfigCommand(program);
registerContextCommand(program);
registerVerifyCommand(program);
registerRepairCommand(program);
registerBackupCommand(program);
registerRestoreCommand(program);

program.commandsGroup("Archive:");
registerCreditsCommand(program);
registerArchiveCommand(program);

program.parseAsync().catch((err) => {
	const message = err instanceof Error ? err.message : String(err);
	if (process.argv.includes("--json")) {
		writeData(JSON.stringify({ error: message }));
	} else {
		error(message);
	}
	if (process.env.DEBUG && err instanceof Error && err.stack) {
		console.error(err.stack);
	}
	process.exit(1);
});
