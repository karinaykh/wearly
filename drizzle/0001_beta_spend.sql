CREATE TABLE `beta_monthly_spend` (
	`month` text PRIMARY KEY NOT NULL,
	`used_micros` integer NOT NULL,
	`stopped` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "beta_spend_nonnegative" CHECK("beta_monthly_spend"."used_micros" >= 0)
);
