-- Kitchen app: why a job was paused (Break, Waiting on ingredients, Kashrut check, Equipment issue, Helping another job).
-- Stored on the stretch of work that the pause ended.
ALTER TABLE op_step_time ADD COLUMN note TEXT;
