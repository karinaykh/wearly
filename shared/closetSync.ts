export type RecordKind = "item" | "look" | "page";

export interface ClosetRecord {
  kind: RecordKind;
  id: string;
  data: Record<string, unknown>;
  files: Record<string, string>;
}

export interface ClosetSnapshot {
  account: string;
  revision: number;
  resetRevision: number;
  records: ClosetRecord[];
}

export type ClosetOperation =
  | { type: "put"; record: ClosetRecord }
  | { type: "delete"; kind: RecordKind; id: string }
  | { type: "reset" };
