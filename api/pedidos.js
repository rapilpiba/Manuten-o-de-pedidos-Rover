import { garantirTabelas } from './_lib/db.js';
import { rota, corpo } from './_lib/http.js';
import { chaveId } from '../src/lib/format.js';

export default rota(['POST', 'PATCH'], async (req, res) => {
  const db = await garantirTabelas();
  const b = corpo(req);

  if (req.method === 'POST') {
    const descricao = String(b.descricao ?? '').trim().slice(0, 500);
    // Um único comando: confere funcionário/produto ativos, copia nome e preço
    // e pega o número da sequência. Sem corrida entre aparelhos e sem número
    // repetido ou "queimado" quando o cadastro não existe.
    const [pedido] = await db`
      INSERT INTO pedidos (funcionario_id, funcionario_nome, produto_id, produto_nome, preco_centavos, descricao)
      SELECT f.id, f.nome, p.id, p.nome, p.preco_centavos, ${descricao}
      FROM funcionarios f, produtos p
      WHERE f.chave = ${chaveId(b.funcionarioId)} AND f.ativo
        AND p.chave = ${chaveId(b.produtoId)} AND p.ativo
      RETURNING id, numero, funcionario_id AS "funcionarioId", funcionario_nome AS "funcionarioNome",
        produto_id AS "produtoId", produto_nome AS "produtoNome", preco_centavos AS "precoCentavos",
        descricao, situacao, criado_em AS "criadoEm", cancelado_em AS "canceladoEm",
        motivo_cancelamento AS "motivoCancelamento"`;
    if (!pedido) return res.status(400).json({ erro: 'Funcionário ou produto inexistente ou inativo.' });
    return res.status(201).json({ item: pedido });
  }

  const motivo = String(b.motivo ?? '').trim().slice(0, 300) || null;
  const [pedido] = await db`
    UPDATE pedidos SET situacao = 'CANCELADO', cancelado_em = now(), motivo_cancelamento = ${motivo}
    WHERE id::text = ${String(b.id ?? '')} AND situacao = 'CONFIRMADO'
    RETURNING id, numero, funcionario_id AS "funcionarioId", funcionario_nome AS "funcionarioNome",
      produto_id AS "produtoId", produto_nome AS "produtoNome", preco_centavos AS "precoCentavos",
      descricao, situacao, criado_em AS "criadoEm", cancelado_em AS "canceladoEm",
      motivo_cancelamento AS "motivoCancelamento"`;
  if (!pedido) return res.status(404).json({ erro: 'Pedido não encontrado ou já cancelado.' });
  return res.status(200).json({ item: pedido });
});
