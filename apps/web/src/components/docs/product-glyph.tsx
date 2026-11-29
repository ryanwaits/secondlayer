import type { ProductKey } from "@/app/(www)/docs/products";
import {
	LayersIcon,
	PulseIcon,
	RowsIcon,
	TableIcon,
	WavesIcon,
} from "@/components/site/icons";
import type { ReactNode } from "react";

export const PRODUCT_GLYPH: Record<ProductKey, () => ReactNode> = {
	archive: LayersIcon,
	streams: WavesIcon,
	index: RowsIcon,
	subgraphs: TableIcon,
	webhooks: PulseIcon,
};
