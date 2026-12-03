import { SecondLayer } from "@secondlayer/sdk";

const sl = new SecondLayer();

const manifest = await sl.archive.latest();
const wanted = sl.archive.partitions(manifest, {
	dataset: "blocks",
	fromBlock: 0,
	toBlock: 99_999,
});
const paths = wanted.map((p) => p.path);

// !callout[/fetch/] Blocks, transactions and events need no key. Each URL is short-lived.
const { urls } = await sl.archive.fetch({ paths, flow: "bootstrap" });

for (const partition of wanted) {
	const url = urls.find((u) => u.path === partition.path)?.url;
	// !callout[/download/] Checks the sha256 against the manifest before returning the bytes.
	const bytes = await sl.archive.download(partition, { url });
	await Bun.write(`archive/${partition.path}`, bytes);
}
