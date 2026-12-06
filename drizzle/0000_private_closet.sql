CREATE TABLE `closet_heads` (
	`owner` text PRIMARY KEY NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`reset_revision` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `closet_records` (
	`owner` text NOT NULL,
	`kind` text NOT NULL,
	`id` text NOT NULL,
	`data` text,
	`files` text NOT NULL,
	PRIMARY KEY(`owner`, `kind`, `id`)
);
--> statement-breakpoint
CREATE TABLE `closet_receipts` (
	`owner` text NOT NULL,
	`request_id` text NOT NULL,
	`attempt` text NOT NULL,
	`signature` text NOT NULL,
	`revision` integer NOT NULL,
	PRIMARY KEY(`owner`, `request_id`)
);
--> statement-breakpoint
CREATE TABLE `closet_files` (
	`owner` text NOT NULL,
	`digest` text NOT NULL,
	`object_key` text NOT NULL,
	`content_type` text NOT NULL,
	`ready` integer DEFAULT 0 NOT NULL,
	`used` integer DEFAULT 0 NOT NULL,
	`touched_at` integer NOT NULL,
	PRIMARY KEY(`owner`, `digest`)
);
--> statement-breakpoint
CREATE TABLE `closet_garbage` (
	`owner` text NOT NULL,
	`object_key` text NOT NULL,
	PRIMARY KEY(`owner`, `object_key`)
);
