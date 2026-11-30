-- Compras separadas em prioritárias e não prioritárias.

ALTER TABLE list_items ADD COLUMN priority BOOLEAN DEFAULT false NOT NULL;
