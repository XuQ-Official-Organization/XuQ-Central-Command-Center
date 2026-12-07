PRAGMA foreign_keys = ON;

-- Project dependencies are workspace-scoped relationships. They do not
-- trigger task execution or mutate either project.
CREATE TABLE IF NOT EXISTS project_dependencies (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  depends_on_project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK(project_id <> depends_on_project_id),
  UNIQUE(owner_id, project_id, depends_on_project_id)
);

CREATE INDEX IF NOT EXISTS idx_project_dependencies_owner_project
  ON project_dependencies(owner_id, project_id, depends_on_project_id);

CREATE INDEX IF NOT EXISTS idx_project_dependencies_owner_dependency
  ON project_dependencies(owner_id, depends_on_project_id, project_id);

CREATE TRIGGER IF NOT EXISTS project_dependencies_owner_insert
BEFORE INSERT ON project_dependencies
WHEN
  NOT EXISTS (SELECT 1 FROM projects WHERE id = NEW.project_id AND owner_id = NEW.owner_id)
  OR NOT EXISTS (SELECT 1 FROM projects WHERE id = NEW.depends_on_project_id AND owner_id = NEW.owner_id)
BEGIN
  SELECT RAISE(ABORT, 'project dependency owner mismatch');
END;

CREATE TRIGGER IF NOT EXISTS project_dependencies_owner_update
BEFORE UPDATE OF owner_id, project_id, depends_on_project_id ON project_dependencies
WHEN
  NOT EXISTS (SELECT 1 FROM projects WHERE id = NEW.project_id AND owner_id = NEW.owner_id)
  OR NOT EXISTS (SELECT 1 FROM projects WHERE id = NEW.depends_on_project_id AND owner_id = NEW.owner_id)
BEGIN
  SELECT RAISE(ABORT, 'project dependency owner mismatch');
END;
