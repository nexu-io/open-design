-- Preserve the original failed attempt and its two observed heads. A separately
-- authorized restore is not a success or a retry of that attempt.
ALTER TABLE design_mcp_requests
  DROP CONSTRAINT design_mcp_requests_state_check,
  ADD CONSTRAINT design_mcp_requests_state_check CHECK (state IN
    ('acquired','recovering','completed','not_applied','unknown','committed','quarantined')),
  ADD COLUMN recovery_operation_id TEXT,
  ADD COLUMN recovery_version_id TEXT,
  ADD COLUMN reconciled_at TIMESTAMPTZ,
  ADD CONSTRAINT design_mcp_quarantine_evidence CHECK (
    (state <> 'quarantined' AND recovery_operation_id IS NULL AND recovery_version_id IS NULL AND reconciled_at IS NULL)
    OR (state = 'quarantined' AND recovery_operation_id IS NOT NULL AND recovery_version_id IS NOT NULL
      AND reconciled_at IS NOT NULL AND failure_code IS NOT NULL AND shelf_revision IS NOT NULL
      AND shelf_revision - 1 = expected_revision AND design_revision = expected_revision
      AND base_version_id IS NOT NULL AND design_version_id IS NOT DISTINCT FROM base_version_id
      AND verified_key IS NULL AND replay_until IS NULL)
  );

CREATE UNIQUE INDEX design_mcp_recovery_operation ON design_mcp_requests (shelf_project_id, recovery_operation_id)
  WHERE state = 'quarantined';

DROP INDEX design_mcp_pending_project;
CREATE UNIQUE INDEX design_mcp_pending_project ON design_mcp_requests (project_id)
  WHERE state NOT IN ('not_applied','completed','quarantined');
