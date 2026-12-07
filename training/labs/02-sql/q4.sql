-- Lab 02 · q4
-- For every ACTIVE project, how many assignments are current today?
-- Current: starts_on <= current_date AND (ends_on IS NULL OR ends_on >= current_date).
-- Projects with no current assignment must appear with 0.
-- Return: project name, current_assignments   (by project name)

