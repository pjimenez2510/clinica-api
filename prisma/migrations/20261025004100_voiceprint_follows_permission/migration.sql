-- voiceprint_follows_permission
--
-- AS-420 to AS-422, AS-426 (D-269 §1 and §2, D-270 §5, LOPDP art. 26). The
-- voiceprint is kept only while its owner holds `assistant:voiceprint`, and a
-- phrase the model could not decide keeps its source with no label.

-- AS-422, AS-423. Holding the permission NOW: an active account, a grant not
-- revoked, an active role that has it. The same reading the token's roles get
-- (`RolePermissionRegistry`), asked of the rows.
CREATE FUNCTION voiceprint_permission_held(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM "app_user" u
      JOIN "user_role_grant" g ON g."user_id" = u."id" AND g."revoked_at" IS NULL
      JOIN "role" r            ON r."id" = g."role_id" AND r."active"
      JOIN "role_permission" p ON p."role_id" = r."id"
                              AND p."permission_code" = 'assistant:voiceprint'
     WHERE u."id" = p_user_id
       AND u."active")
$$;

-- AS-420, AS-421. Deletes the voiceprint of each of these people who no
-- longer hold the permission, and trails every deletion as `DELETE`
-- (identifiers only, never the vector), in the transaction of the change that
-- caused it. Who acted is what `auth` set in `app.actor_user_id`; the cause
-- goes in the context.
--
-- The transaction lock orders this against AS-422: a registration that read
-- the permission still held commits before this looks, and this deletes it;
-- one that comes after reads the permission gone and is refused.
CREATE FUNCTION professional_voiceprint_drop_unpermitted(
  p_user_ids UUID[],
  p_context_type TEXT,
  p_context_id TEXT
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  -- The rows first, then the lock: the order a change of the switch takes
  -- them (its row, then the lock in `professional_voiceprint_requires_permission`),
  -- or the two could wait on each other (security review).
  PERFORM 1 FROM "professional_voiceprint"
    WHERE "user_id" = ANY (p_user_ids)
    ORDER BY "user_id"
    FOR UPDATE;
  -- Taken even when nobody here has a voiceprint YET: one being registered
  -- is not visible before it commits, and looking first would let it in.
  PERFORM pg_advisory_xact_lock(hashtext('professional_voiceprint'));
  WITH dropped AS (
    DELETE FROM "professional_voiceprint"
     WHERE "user_id" = ANY (p_user_ids)
       AND NOT voiceprint_permission_held("user_id")
    RETURNING "user_id"
  )
  INSERT INTO "access_audit"
    ("user_id", "resource_type", "resource_id", "action",
     "context_type", "context_id")
  SELECT NULLIF(current_setting('app.actor_user_id', true), '')::uuid,
         'professional_voiceprint', d."user_id"::text, 'DELETE',
         p_context_type, p_context_id
    FROM dropped d;
END;
$$;

-- AS-420, AS-421. The causes of a deletion join the closed list of contexts
-- (AG-073): the account, the grant or the role whose change took the
-- permission away. One line here and one in `AccessContext`.
-- NOT VALID, then VALIDATE: the trail is never purged, and checking it whole
-- under the lock of ADD CONSTRAINT would stop every access being recorded.
ALTER TABLE "access_audit"
  DROP CONSTRAINT "access_audit_context_declared_types",
  ADD CONSTRAINT "access_audit_context_declared_types"
    CHECK ("context_type" IS NULL
           OR "context_type" IN ('agenda_entry', 'app_user', 'user_role_grant', 'role'))
    NOT VALID;
ALTER TABLE "access_audit" VALIDATE CONSTRAINT "access_audit_context_declared_types";

-- WHY THE FOUR TRIGGERS BELOW ARE DEFERRED TO THE COMMIT. Administration
-- rewrites what it saves: a role's permissions are deleted and inserted
-- again, a grant moved to another site is revoked and granted anew. Asked
-- after the DELETE, the role holds nothing and every voiceprint of its
-- holders would go, though the permission never left (clinical review G-1,
-- I-1). At the commit, still inside the transaction, the question is asked
-- of what the change leaves — as `trg_role_permission_keep_an_administrator`.

-- AS-420. The account switched off.
CREATE FUNCTION app_user_drops_voiceprint()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM professional_voiceprint_drop_unpermitted(
    ARRAY[NEW."id"], 'app_user', NEW."id"::text);
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_app_user_drops_voiceprint
  AFTER UPDATE OF "active" ON "app_user"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (OLD."active" AND NOT NEW."active")
  EXECUTE FUNCTION app_user_drops_voiceprint();

-- AS-421. A grant revoked, moved or deleted: its holder is asked again.
CREATE FUNCTION user_role_grant_drops_voiceprint()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM professional_voiceprint_drop_unpermitted(
    ARRAY[OLD."user_id"], 'user_role_grant', OLD."id"::text);
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_user_role_grant_drops_voiceprint
  AFTER UPDATE OR DELETE ON "user_role_grant"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION user_role_grant_drops_voiceprint();

-- AS-421. Everyone holding the role, when it loses the permission or is
-- switched off.
CREATE FUNCTION role_drops_voiceprint(p_role_id UUID)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM professional_voiceprint_drop_unpermitted(
    ARRAY(SELECT DISTINCT "user_id" FROM "user_role_grant"
           WHERE "role_id" = p_role_id AND "revoked_at" IS NULL),
    'role', p_role_id::text);
END;
$$;

CREATE FUNCTION role_permission_drops_voiceprint()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM role_drops_voiceprint(OLD."role_id");
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_role_permission_drops_voiceprint
  AFTER UPDATE OR DELETE ON "role_permission"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (OLD."permission_code" = 'assistant:voiceprint')
  EXECUTE FUNCTION role_permission_drops_voiceprint();

CREATE FUNCTION role_drops_voiceprint_when_off()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM role_drops_voiceprint(NEW."id");
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_role_drops_voiceprint
  AFTER UPDATE OF "active" ON "role"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (OLD."active" AND NOT NEW."active")
  EXECUTE FUNCTION role_drops_voiceprint_when_off();

-- AS-422. No voiceprint of whoever does not hold the permission. After the
-- lock, so a withdrawal that is committing is seen (see above).
CREATE FUNCTION professional_voiceprint_requires_permission()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('professional_voiceprint'));
  IF NOT voiceprint_permission_held(NEW."user_id") THEN
    RAISE EXCEPTION 'professional_voiceprint_requires_permission: its owner does not hold assistant:voiceprint'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'professional_voiceprint_requires_permission';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_professional_voiceprint_requires_permission
  BEFORE INSERT OR UPDATE ON "professional_voiceprint"
  FOR EACH ROW
  EXECUTE FUNCTION professional_voiceprint_requires_permission();

-- AS-426 (CAI-022). A phrase the model heard and could not decide: no label,
-- source `MODEL`, so a later correction of the model may still label it, and
-- a line heard without a voiceprint (no source) is still never touched. Each
-- case spelled out: a NULL inside `IN` would make the CHECK pass.
ALTER TABLE "transcript_segment"
  DROP CONSTRAINT "transcript_segment_speaker_known",
  ADD CONSTRAINT "transcript_segment_speaker_known"
    CHECK (CASE WHEN "speaker" IS NULL
                THEN "speaker_source" IS NULL OR "speaker_source" = 'MODEL'
                ELSE "speaker" IN ('PROFESSIONAL', 'PATIENT')
                     AND "speaker_source" IS NOT NULL
                     AND "speaker_source" IN ('MODEL', 'PROFESSIONAL')
           END);

-- AS-424 (clinical review I-2). Once the 002 of the attention is signed, who
-- said a line does not change — by hand or by the model correcting itself
-- while a listening finishes. The stores ask it in their own statements; this
-- is what holds whatever path writes.
CREATE FUNCTION transcript_segment_label_closes_with_signature()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF (NEW."speaker", NEW."speaker_source")
       IS DISTINCT FROM (OLD."speaker", OLD."speaker_source")
     AND EXISTS (SELECT 1 FROM "clinical_note"
                  WHERE "encounter_id" = NEW."encounter_id"
                    AND "form_code" = '002'
                    AND "signed_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'transcript_segment_label_closes_with_signature: the 002 of the attention is signed'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'transcript_segment_label_closes_with_signature';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_transcript_segment_label_closes_with_signature
  BEFORE UPDATE OF "speaker", "speaker_source" ON "transcript_segment"
  FOR EACH ROW
  EXECUTE FUNCTION transcript_segment_label_closes_with_signature();
