-- Keep private receipt data out of public version records, including during rollback.
CREATE TABLE design_commit_inputs (
  version_id TEXT PRIMARY KEY REFERENCES design_project_versions(version_id) ON DELETE CASCADE,
  input_hash TEXT NOT NULL,
  import_path TEXT
);
