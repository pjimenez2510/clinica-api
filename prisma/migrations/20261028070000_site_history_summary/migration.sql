-- AS-537, D-313 §6. Whether the history summary goes with the assistant at
-- the site. Off everywhere, the existing sites included: it is switched on
-- only once the measurement shows it helps without inventing (D-306 §6).
ALTER TABLE "site_parameter"
  ADD COLUMN "assistant_history_summary_enabled" BOOLEAN NOT NULL DEFAULT false;
