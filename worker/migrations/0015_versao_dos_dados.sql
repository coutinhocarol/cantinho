-- Versão dos dados da conta: cada gravação soma 1. Quem grava a partir de uma versão antiga é recusado
-- e precisa juntar as mudanças antes, em vez de sobrescrever o que outro aparelho salvou.

ALTER TABLE user_state ADD COLUMN rev INTEGER DEFAULT 0 NOT NULL;
