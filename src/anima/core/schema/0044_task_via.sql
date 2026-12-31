-- One companion can be at work in several apps. The app that wrote a version down is kept beside its author.
ALTER TABLE project_task_versions ADD COLUMN via TEXT NOT NULL DEFAULT '';
