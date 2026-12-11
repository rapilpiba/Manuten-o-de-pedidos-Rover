import { randomUUID } from 'node:crypto';
import { garantirTabelas } from './_lib/db.js';
import { rota, corpo } from './_lib/http.js';
import { LER_TUDO, montarDados } from './dados.js';
import { migrar } from '../src/lib/storage.js';
import { chaveId } from '../src/lib/format.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Mantém o primeiro de cada chave; devolve a lista e quantos foram descartados. */
function semRepetidos(lista, chave) {
  const vistos = new Set();
  const ficam = [];
  for (const item of lista) {
    const k = chave(item);
    if (vistos.has(k)) continue;
    vistos.add(k);
    ficam.push(item);
  }
  return { ficam, descartados: lista.length - ficam.length };
}

const INT_MAX = 2147483647;

/** Data legível em ISO, ou null. Backups antigos podem trazer texto qualquer. */
function dataValida(v) {
  if (v == null || v === '') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Inteiro dentro do limite do banco (integer), ou null. */
function inteiro(v, minimo) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= minimo && n <= INT_MAX ? n : null;
}

/**
 * Ajusta o que o Postgres recusaria (data ilegível, número fora do limite) em
 * vez de derrubar a importação inteira. Quem não tem como ser aproveitado é
 * descartado e entra na contagem de "ignorados".
 */
function prepararParaBanco(limpo, agora) {
  const cadastro = (x) => ({ ...x, criadoEm: dataValida(x.criadoEm) || agora });
  const funcionarios = limpo.funcionarios.map(cadastro);
  const produtos = limpo.produtos
    .map((x) => ({ ...cadastro(x), precoCentavos: inteiro(x.precoCentavos, 0) }))
    .filter((x) => x.precoCentavos !== null);
  const pedidos = limpo.pedidos
    .map((x) => ({
      ...x,
      numero: inteiro(x.numero, 1),
      precoCentavos: inteiro(x.precoCentavos, 0),
      criadoEm: dataValida(x.criadoEm),
      canceladoEm: dataValida(x.canceladoEm)
    }))
    .filter((x) => x.numero !== null && x.precoCentavos !== null && x.criadoEm !== null);
  const descartados = (limpo.produtos.length - produtos.length) + (limpo.pedidos.length - pedidos.length);
  return { funcionarios, produtos, pedidos, descartados };
}

/** Substitui TODOS os dados do servidor pelo conteúdo enviado (cópia ou migração). */
export default rota(['POST'], async (req, res) => {
  const b = corpo(req);
  const reconhecido = b && typeof b === 'object' && !Array.isArray(b) &&
    ['funcionarios', 'produtos', 'pedidos'].every((c) => Array.isArray(b[c]));
  if (!reconhecido) return res.status(400).json({ erro: 'Arquivo inválido.' });

  const db = await garantirTabelas();
  const migrado = migrar(b);
  const pronto = prepararParaBanco(migrado, new Date().toISOString());
  const limpo = { ...migrado, funcionarios: pronto.funcionarios, produtos: pronto.produtos, pedidos: pronto.pedidos };
  const f = semRepetidos(limpo.funcionarios, (x) => chaveId(x.id));
  const p = semRepetidos(limpo.produtos, (x) => chaveId(x.id));
  const n = semRepetidos(limpo.pedidos, (x) => x.numero);

  const funcionarios = f.ficam.map((x) => ({ ...x, chave: chaveId(x.id) }));
  const produtos = p.ficam.map((x) => ({ ...x, chave: chaveId(x.id) }));
  const pedidos = n.ficam.map((x) => ({ ...x, id: UUID.test(x.id) ? x.id : randomUUID() }));
  const maiorNumero = pedidos.reduce((m, x) => Math.max(m, x.numero), 0);
  const ultimo = Math.min(Math.max(limpo.proximoPedido - 1, maiorNumero, 0), INT_MAX);

  await db.transaction([
    db`SELECT pg_advisory_xact_lock(7240002)`,
    db`DELETE FROM pedidos`,
    db`DELETE FROM funcionarios`,
    db`DELETE FROM produtos`,
    db`INSERT INTO funcionarios (id, chave, nome, ativo, criado_em)
       SELECT id, chave, nome, ativo, "criadoEm" FROM jsonb_to_recordset(${JSON.stringify(funcionarios)}::jsonb)
       AS t(id text, chave text, nome text, ativo boolean, "criadoEm" timestamptz)`,
    db`INSERT INTO produtos (id, chave, nome, preco_centavos, ativo, criado_em)
       SELECT id, chave, nome, "precoCentavos", ativo, "criadoEm" FROM jsonb_to_recordset(${JSON.stringify(produtos)}::jsonb)
       AS t(id text, chave text, nome text, "precoCentavos" integer, ativo boolean, "criadoEm" timestamptz)`,
    db`INSERT INTO pedidos (id, numero, funcionario_id, funcionario_nome, produto_id, produto_nome,
         preco_centavos, descricao, situacao, criado_em, cancelado_em, motivo_cancelamento)
       SELECT id, numero, "funcionarioId", "funcionarioNome", "produtoId", "produtoNome",
         "precoCentavos", descricao, situacao, "criadoEm", "canceladoEm", "motivoCancelamento"
       FROM jsonb_to_recordset(${JSON.stringify(pedidos)}::jsonb)
       AS t(id uuid, numero integer, "funcionarioId" text, "funcionarioNome" text, "produtoId" text,
            "produtoNome" text, "precoCentavos" integer, descricao text, situacao text,
            "criadoEm" timestamptz, "canceladoEm" timestamptz, "motivoCancelamento" text)`,
    db`SELECT setval('pedido_numero_seq', ${Math.max(ultimo, 1)}::bigint, ${ultimo > 0}::boolean)`
  ]);

  const resultado = await db.transaction(LER_TUDO(db));
  res.status(200).json({
    dados: montarDados(resultado),
    descartados: pronto.descartados + f.descartados + p.descartados + n.descartados
  });
});
