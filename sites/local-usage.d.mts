import type { UsageDB } from "./testerUsage.ts";

export function localUsageDB(path?: string): UsageDB & { close(): void };
