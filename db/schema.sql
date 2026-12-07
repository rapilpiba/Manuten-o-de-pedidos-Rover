-- Esquema do banco da Rover Pizzaria (Postgres / Neon).
-- A API cria estas tabelas sozinha na primeira chamada (api/_lib/db.js);
-- este arquivo existe para consulta e para rodar à mão, se preferir.

CREATE SEQUENCE IF NOT EXISTS pedido_numero_seq;

-- "chave" é o ID normalizado (01 = 1 = 001; P1 = p1). O UNIQUE nela é o que
-- impede, no banco, dois cadastros com o "mesmo" ID, mesmo com cliques
-- simultâneos de dois aparelhos.
CREATE TABLE IF NOT EXISTS funcionarios (
  id         text PRIMARY KEY,
  chave      text NOT NULL UNIQUE,
  nome       text NOT NULL,
  ativo      boolean NOT NULL DEFAULT true,
  criado_em  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS produtos (
  id              text PRIMARY KEY,
  chave           text NOT NULL UNIQUE,
  nome            text NOT NULL,
  preco_centavos  integer NOT NULL CHECK (preco_centavos >= 0),
  ativo           boolean NOT NULL DEFAULT true,
  criado_em       timestamptz NOT NULL DEFAULT now()
);

-- O pedido guarda cópia do nome e do preço (regra de auditoria): editar o
-- cadastro depois não altera pedidos já lançados.
CREATE TABLE IF NOT EXISTS pedidos (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  numero                integer NOT NULL UNIQUE DEFAULT nextval('pedido_numero_seq'),
  funcionario_id        text NOT NULL,
  funcionario_nome      text NOT NULL,
  produto_id            text NOT NULL,
  produto_nome          text NOT NULL,
  preco_centavos        integer NOT NULL CHECK (preco_centavos >= 0),
  descricao             text NOT NULL DEFAULT '',
  situacao              text NOT NULL DEFAULT 'CONFIRMADO' CHECK (situacao IN ('CONFIRMADO', 'CANCELADO')),
  criado_em             timestamptz NOT NULL DEFAULT now(),
  cancelado_em          timestamptz,
  motivo_cancelamento   text
);

CREATE INDEX IF NOT EXISTS pedidos_criado_em_idx ON pedidos (criado_em DESC);
