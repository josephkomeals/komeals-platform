-- Production: steps with the same Order number now run at the same time.
-- Items saved before tasks and machine steps shared one order have both numbered from 1 (tasks first, then machines).
-- Keep their meaning by moving those items' machine steps after their tasks. Only rank changes; no rows are removed.
UPDATE item_steps
SET rank = rank + (SELECT MAX(t.rank) FROM item_tasks t WHERE t.item_id = item_steps.item_id)
WHERE item_id IN (SELECT DISTINCT s.item_id FROM item_steps s JOIN item_tasks t ON t.item_id = s.item_id AND t.rank = s.rank);
