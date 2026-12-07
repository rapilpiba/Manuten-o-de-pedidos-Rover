import { neon } from '@neondatabase/serverless';

let sql = null;
let tabelas = null;

/** Testes injetam um banco em memória aqui. */
export function definirSql(substituto) {
  sql = substituto;
  tabelas = null;
}

export function conectar() {
  if (!sql) {
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!url) throw new Error('DATABASE_URL não está configurada.');
    sql = neon(url);
  }
  return sql;
}

/**
 * Cria as tabelas se ainda não existirem. É idempotente e roda uma vez por
 * instância da função. O advisory lock evita que duas instâncias subindo ao
 * mesmo tempo disputem o CREATE.
 */
export async function garantirTabelas() {
  const db = conectar();
  tabelas ??= db.transaction([
    db`SELECT pg_advisory_xact_lock(7240001)`,
    db`CREATE SEQUENCE IF NOT EXISTS pedido_numero_seq`,
    db`CREATE TABLE IF NOT EXISTS funcionarios (
      id text PRIMARY KEY,
      chave text NOT NULL UNIQUE,
      nome text NOT NULL,
      ativo boolean NOT NULL DEFAULT true,
      criado_em timestamptz NOT NULL DEFAULT now()
    )`,
    db`CREATE TABLE IF NOT EXISTS produtos (
      id text PRIMARY KEY,
      chave text NOT NULL UNIQUE,
      nome text NOT NULL,
      preco_centavos integer NOT NULL CHECK (preco_centavos >= 0),
      ativo boolean NOT NULL DEFAULT true,
      criado_em timestamptz NOT NULL DEFAULT now()
    )`,
    db`CREATE TABLE IF NOT EXISTS pedidos (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      numero integer NOT NULL UNIQUE DEFAULT nextval('pedido_numero_seq'),
      funcionario_id text NOT NULL,
      funcionario_nome text NOT NULL,
      produto_id text NOT NULL,
      produto_nome text NOT NULL,
      preco_centavos integer NOT NULL CHECK (preco_centavos >= 0),
      descricao text NOT NULL DEFAULT '',
      situacao text NOT NULL DEFAULT 'CONFIRMADO' CHECK (situacao IN ('CONFIRMADO', 'CANCELADO')),
      criado_em timestamptz NOT NULL DEFAULT now(),
      cancelado_em timestamptz,
      motivo_cancelamento text
    )`,
    db`CREATE INDEX IF NOT EXISTS pedidos_criado_em_idx ON pedidos (criado_em DESC)`
  ]).catch((erro) => {
    tabelas = null;
    throw erro;
  });
  await tabelas;
  return db;
}
