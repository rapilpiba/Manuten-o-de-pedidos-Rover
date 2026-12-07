import { garantirTabelas } from './_lib/db.js';
import { rota, corpo, ehViolacaoDeUnico } from './_lib/http.js';
import { chaveId, lerPreco } from '../src/lib/format.js';

function lerEntrada(b) {
  const tipo = b.tipo === 'funcionarios' ? 'funcionarios' : b.tipo === 'produtos' ? 'produtos' : null;
  const id = String(b.id ?? '').trim();
  const nome = String(b.nome ?? '').trim();
  if (!tipo) return { erro: 'Tipo de cadastro inválido.' };
  if (!id || !nome) return { erro: 'Informe ID e nome.' };
  if (id.length > 40 || nome.length > 120) return { erro: 'ID ou nome grande demais.' };
  const precoCentavos = tipo === 'produtos' ? lerPreco(b.preco) : 0;
  if (precoCentavos === null) return { erro: 'Informe um preço válido (ex.: 49,90).' };
  const idOriginal = b.idOriginal ? String(b.idOriginal) : null;
  return { tipo, id, nome, precoCentavos, ativo: b.ativo !== false, chave: chaveId(id), idOriginal };
}

async function salvar(db, e) {
  const [linha] = e.tipo === 'funcionarios'
    ? (e.idOriginal
      ? await db`UPDATE funcionarios SET id = ${e.id}, chave = ${e.chave}, nome = ${e.nome}, ativo = ${e.ativo}
                 WHERE id = ${e.idOriginal}
                 RETURNING id, nome, ativo, criado_em AS "criadoEm"`
      : await db`INSERT INTO funcionarios (id, chave, nome, ativo) VALUES (${e.id}, ${e.chave}, ${e.nome}, true)
                 RETURNING id, nome, ativo, criado_em AS "criadoEm"`)
    : (e.idOriginal
      ? await db`UPDATE produtos SET id = ${e.id}, chave = ${e.chave}, nome = ${e.nome},
                   preco_centavos = ${e.precoCentavos}, ativo = ${e.ativo}
                 WHERE id = ${e.idOriginal}
                 RETURNING id, nome, preco_centavos AS "precoCentavos", ativo, criado_em AS "criadoEm"`
      : await db`INSERT INTO produtos (id, chave, nome, preco_centavos, ativo)
                 VALUES (${e.id}, ${e.chave}, ${e.nome}, ${e.precoCentavos}, true)
                 RETURNING id, nome, preco_centavos AS "precoCentavos", ativo, criado_em AS "criadoEm"`);
  return linha;
}

export default rota(['POST', 'PATCH'], async (req, res) => {
  const db = await garantirTabelas();
  const b = corpo(req);

  if (req.method === 'PATCH') {
    const id = String(b.id ?? '');
    const [linha] = b.tipo === 'funcionarios'
      ? await db`UPDATE funcionarios SET ativo = NOT ativo WHERE id = ${id}
                 RETURNING id, nome, ativo, criado_em AS "criadoEm"`
      : await db`UPDATE produtos SET ativo = NOT ativo WHERE id = ${id}
                 RETURNING id, nome, preco_centavos AS "precoCentavos", ativo, criado_em AS "criadoEm"`;
    if (!linha) return res.status(404).json({ erro: 'Cadastro não encontrado.' });
    return res.status(200).json({ item: linha });
  }

  const e = lerEntrada(b);
  if (e.erro) return res.status(400).json({ erro: e.erro });

  try {
    const linha = await salvar(db, e);
    if (!linha) return res.status(404).json({ erro: 'Cadastro não encontrado.' });
    return res.status(200).json({ item: linha });
  } catch (erro) {
    // O UNIQUE em "chave" é a garantia final contra IDs repetidos (01 = 1).
    if (ehViolacaoDeUnico(erro)) {
      return res.status(409).json({
        erro: e.tipo === 'funcionarios' ? 'Já existe um funcionário com este ID.' : 'Já existe um produto com este ID.'
      });
    }
    throw erro;
  }
});
