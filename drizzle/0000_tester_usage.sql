CREATE TABLE `tester_image_jobs` (
	`account` text NOT NULL,
	`kind` text NOT NULL,
	`request_id` text NOT NULL,
	`day` integer NOT NULL,
	`units` integer NOT NULL,
	`token` text NOT NULL,
	`lease_until` integer,
	PRIMARY KEY(`account`, `kind`, `request_id`)
);
--> statement-breakpoint
CREATE INDEX `tester_jobs_by_day` ON `tester_image_jobs` (`account`,`kind`,`day`);--> statement-breakpoint
CREATE TABLE `tester_attempts` (
	`account` text NOT NULL,
	`kind` text NOT NULL,
	`bucket` integer NOT NULL,
	`used` integer NOT NULL,
	PRIMARY KEY(`account`, `kind`)
);
