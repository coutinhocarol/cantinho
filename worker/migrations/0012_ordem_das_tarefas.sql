-- Tarefas ficam na ordem que a pessoa escolhe (arrastando na Bora).

ALTER TABLE tasks ADD COLUMN sort_order INTEGER DEFAULT 0 NOT NULL;
