import { garantirTabelas } from './_lib/db.js';
import { rota } from './_lib/http.js';

export const LER_TUDO = (db) => [
  db`SELECT id, nome, ativo, criado_em AS "criadoEm" FROM funcionarios ORDER BY criado_em, id`,
  db`SELECT id, nome, preco_centavos AS "precoCentavos", ativo, criado_em AS "criadoEm" FROM produtos ORDER BY criado_em, id`,
  db`SELECT id, numero, funcionario_id AS "funcionarioId", funcionario_nome AS "funcionarioNome",
            produto_id AS "produtoId", produto_nome AS "produtoNome", preco_centavos AS "precoCentavos",
            descricao, situacao, criado_em AS "criadoEm", cancelado_em AS "canceladoEm",
            motivo_cancelamento AS "motivoCancelamento"
     FROM pedidos ORDER BY numero`,
  db`SELECT last_value, is_called FROM pedido_numero_seq`
];

export function montarDados([funcionarios, produtos, pedidos, [seq]]) {
  const proximoPedido = Number(seq.last_value) + (seq.is_called ? 1 : 0);
  return { versao: 1, funcionarios, produtos, pedidos, proximoPedido };
}

export default rota(['GET'], async (req, res) => {
  const db = await garantirTabelas();
  // Uma transação só: lista de pedidos e contador saem do mesmo instante.
  const resultado = await db.transaction(LER_TUDO(db));
  res.status(200).json(montarDados(resultado));
});
