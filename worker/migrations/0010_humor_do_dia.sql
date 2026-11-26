-- Aba Humor: como o usuário se sentiu em cada dia (um registro por dia).

CREATE TABLE mood_days (
	user_id UUID NOT NULL,
	day DATE NOT NULL,
	mood VARCHAR(8) NOT NULL,
	PRIMARY KEY (user_id, day),
	CONSTRAINT ck_mood_days_mood CHECK (mood in ('bom','medio','ruim')),
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

ALTER TABLE mood_days ENABLE ROW LEVEL SECURITY;
