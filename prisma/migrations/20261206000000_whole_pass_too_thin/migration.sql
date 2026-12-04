-- AS-652 (ADR-017, feat/escucha-una-pasada). A whole pass that answered with
-- less than half the run's words fails as `too-thin`: the service answered,
-- so it is not `service-unavailable`.
ALTER TABLE "listening_final_pass"
  DROP CONSTRAINT "listening_final_pass_whole_reason",
  ADD CONSTRAINT "listening_final_pass_whole_reason"
    CHECK ("whole_reason" IS NULL OR "whole_reason" IN (
      'service-unavailable', 'attention-closed', 'revoked', 'assistant-off',
      'listening-resumed', 'audio-missing', 'too-thin'));
