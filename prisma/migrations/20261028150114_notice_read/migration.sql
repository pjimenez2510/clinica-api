-- AV-002, AV-003, D-311 §1. Which notices of the bell each person has read.
--
-- The notices themselves are NOT stored: they are computed from the state
-- each time and go away when their cause is resolved. What is kept is only
-- «this person saw this one», so the counter goes out and stays out. A key
-- carries the instant of the fact when the fact can happen again (a patient
-- ready twice, raised to red twice), so a recurrence counts again.
--
-- No clinical datum: a user, a key made of a class and identifiers, an
-- instant.
CREATE TABLE "notice_read" (
  "user_id"    UUID         NOT NULL,
  "notice_key" VARCHAR(80)  NOT NULL,
  "read_at"    TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "notice_read_pkey" PRIMARY KEY ("user_id", "notice_key"),
  CONSTRAINT "notice_read_user_fk" FOREIGN KEY ("user_id")
    REFERENCES "app_user" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  -- AV-003. The shape of the vocabulary and nothing else: no free text can
  -- travel in a key. Per class: the facts that recur carry their number
  -- always (`priority`/`ready` the instant in ms, `critical` the result's
  -- id, AV-004); a draft or an order is one fact and carries none. The same
  -- pattern is `NOTICE_KEY_PATTERN` in `notices/domain/notice.ts`.
  CONSTRAINT "notice_read_key_shape" CHECK (
    "notice_key" ~ '^(?:(?:priority|ready|critical):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]{1,15}|(?:note|prescription|order):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'
  )
);
