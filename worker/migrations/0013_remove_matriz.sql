-- Remove o que sobrou da matriz de priorização.

ALTER TABLE tasks DROP COLUMN quad;
ALTER TABLE user_state DROP COLUMN reprio_day;
