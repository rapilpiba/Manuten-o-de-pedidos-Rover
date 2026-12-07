// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { definirSql } from '../db.js';
import dados from '../../dados.js';
import cadastros from '../../cadastros.js';
import pedidos from '../../pedidos.js';
import importar from '../../importar.js';

/**
 * Roda os handlers da API contra um Postgres de verdade (PGlite, em memória),
 * com um adaptador que imita a interface do driver do Neon.
 */
function criarSql(pg) {
  const consulta = (strings, ...values) => {
    let text = strings[0];
    values.forEach((_, i) => { text += `$${i + 1}${strings[i + 1]}`; });
    const q = { text, values, then: (ok, erro) => pg.query(text, values).then((r) => r.rows).then(ok, erro) };
    return q;
  };
  consulta.transaction = (qs) => pg.transaction(async (tx) => {
    const saida = [];
    for (const q of qs) saida.push((await tx.query(q.text, q.values)).rows);
    return saida;
  });
  return consulta;
}

async function chamar(handler, metodo, body, chave = 'segredo') {
  const res = {
    cabecalhos: {},
    setHeader(k, v) { this.cabecalhos[k] = v; },
    status(c) { this.codigo = c; return this; },
    json(j) { this.corpo = j; return this; }
  };
  await handler({ method: metodo, body, headers: { 'x-rover-chave': chave }, url: '/api/teste' }, res);
  return res;
}

let pg;
beforeAll(() => { pg = new PGlite(); });
afterAll(async () => { await pg.close(); });

beforeEach(async () => {
  process.env.ROVER_CHAVE_ACESSO = 'segredo';
  // Banco limpo a cada teste; as tabelas são recriadas pela própria API.
  await pg.exec('DROP TABLE IF EXISTS pedidos, funcionarios, produtos; DROP SEQUENCE IF EXISTS pedido_numero_seq;');
  definirSql(criarSql(pg));
});

const func = (id, nome) => chamar(cadastros, 'POST', { tipo: 'funcionarios', id, nome });
const prod = (id, nome, preco) => chamar(cadastros, 'POST', { tipo: 'produtos', id, nome, preco });

describe('acesso', () => {
  it('recusa sem chave ou com chave errada, e sem chave configurada', async () => {
    expect((await chamar(dados, 'GET', null, 'errada')).codigo).toBe(401);
    expect((await chamar(dados, 'GET', null, '')).codigo).toBe(401);
    delete process.env.ROVER_CHAVE_ACESSO;
    expect((await chamar(dados, 'GET', null)).codigo).toBe(503);
  });
  it('recusa método errado', async () => {
    expect((await chamar(dados, 'POST', {})).codigo).toBe(405);
  });
});

describe('IDs únicos no banco', () => {
  it('01 e 1 são o mesmo funcionário (409), P1 e p1 também', async () => {
    expect((await func('01', 'Maria')).codigo).toBe(200);
    const dup = await func('1', 'João');
    expect(dup.codigo).toBe(409);
    expect(dup.corpo.erro).toContain('funcionário');
    expect((await func('001', 'X')).codigo).toBe(409);
    expect((await func('10', 'Zeca')).codigo).toBe(200);
  });

  it('o mesmo vale para produtos', async () => {
    expect((await prod('P1', 'Pizza', '10,00')).codigo).toBe(200);
    expect((await prod('p1', 'Outra', '12')).codigo).toBe(409);
  });

  it('dois cadastros simultâneos com o "mesmo" ID: só um entra', async () => {
    const [a, b] = await Promise.all([func('7', 'A'), func('07', 'B')]);
    expect([a.codigo, b.codigo].sort()).toEqual([200, 409]);
    const todos = await chamar(dados, 'GET');
    expect(todos.corpo.funcionarios).toHaveLength(1);
  });

  it('editar mantém a regra e permite regravar o próprio ID', async () => {
    await func('01', 'Maria');
    await func('02', 'Ana');
    const conflito = await chamar(cadastros, 'POST', { tipo: 'funcionarios', id: '1', nome: 'Ana', idOriginal: '02' });
    expect(conflito.codigo).toBe(409);
    const ok = await chamar(cadastros, 'POST', { tipo: 'funcionarios', id: '01', nome: 'Maria S.', idOriginal: '01' });
    expect(ok.codigo).toBe(200);
    expect(ok.corpo.item.nome).toBe('Maria S.');
  });

  it('valida entrada', async () => {
    expect((await func('', 'x')).codigo).toBe(400);
    expect((await prod('P1', 'Pizza', 'abc')).codigo).toBe(400);
    expect((await prod('P1', 'Pizza', '1e3')).codigo).toBe(400);
  });
});

describe('pedidos', () => {
  async function preparar() {
    await func('01', 'Maria');
    await prod('P1', 'Pizza', '49,90');
  }

  it('lança com cópia de nome e preço, numeração sequencial, ID tolerante a zeros', async () => {
    await preparar();
    const a = await chamar(pedidos, 'POST', { funcionarioId: '1', produtoId: 'p1', descricao: ' sem cebola ' });
    expect(a.codigo).toBe(201);
    expect(a.corpo.item).toMatchObject({ numero: 1, funcionarioId: '01', funcionarioNome: 'Maria', precoCentavos: 4990, descricao: 'sem cebola' });
    const b = await chamar(pedidos, 'POST', { funcionarioId: '01', produtoId: 'P1' });
    expect(b.corpo.item.numero).toBe(2);

    // Reprecificar não altera o pedido já lançado.
    await chamar(cadastros, 'POST', { tipo: 'produtos', id: 'P1', nome: 'Pizza G', preco: '59,90', idOriginal: 'P1' });
    const todos = (await chamar(dados, 'GET')).corpo;
    expect(todos.pedidos[0]).toMatchObject({ produtoNome: 'Pizza', precoCentavos: 4990 });
    expect(todos.proximoPedido).toBe(3);
  });

  it('recusa cadastro inexistente ou inativo sem gastar número', async () => {
    await preparar();
    expect((await chamar(pedidos, 'POST', { funcionarioId: '99', produtoId: 'P1' })).codigo).toBe(400);
    await chamar(cadastros, 'PATCH', { tipo: 'produtos', id: 'P1' });
    expect((await chamar(pedidos, 'POST', { funcionarioId: '01', produtoId: 'P1' })).codigo).toBe(400);
    await chamar(cadastros, 'PATCH', { tipo: 'produtos', id: 'P1' });
    const ok = await chamar(pedidos, 'POST', { funcionarioId: '01', produtoId: 'P1' });
    expect(ok.corpo.item.numero).toBe(1);
  });

  it('cancela uma vez só', async () => {
    await preparar();
    const { item } = (await chamar(pedidos, 'POST', { funcionarioId: '01', produtoId: 'P1' })).corpo;
    const c = await chamar(pedidos, 'PATCH', { id: item.id, motivo: 'errei' });
    expect(c.corpo.item).toMatchObject({ situacao: 'CANCELADO', motivoCancelamento: 'errei' });
    expect((await chamar(pedidos, 'PATCH', { id: item.id })).codigo).toBe(404);
    expect((await chamar(pedidos, 'PATCH', { id: 'lixo' })).codigo).toBe(404);
  });

  it('pedidos simultâneos recebem números diferentes', async () => {
    await preparar();
    const r = await Promise.all(Array.from({ length: 5 }, () => chamar(pedidos, 'POST', { funcionarioId: '01', produtoId: 'P1' })));
    expect(new Set(r.map((x) => x.corpo.item.numero)).size).toBe(5);
  });
});

describe('importar', () => {
  const base = { funcionarioId: '01', funcionarioNome: 'Maria', produtoId: 'P1', produtoNome: 'Pizza', precoCentavos: 1000, situacao: 'CONFIRMADO', criadoEm: '2026-08-13T15:00:00.000Z' };

  it('substitui tudo, descarta repetidos e continua a numeração', async () => {
    await func('99', 'Velho');
    const r = await chamar(importar, 'POST', {
      funcionarios: [{ id: '01', nome: 'Maria' }, { id: '1', nome: 'Repetido' }],
      produtos: [{ id: 'P1', nome: 'Pizza', precoCentavos: 1000 }],
      pedidos: [{ ...base, id: 'a', numero: 5 }, { ...base, id: 'b', numero: 5 }],
      proximoPedido: 6
    });
    expect(r.codigo).toBe(200);
    expect(r.corpo.descartados).toBe(2);
    expect(r.corpo.dados.funcionarios.map((f) => f.id)).toEqual(['01']);
    expect(r.corpo.dados.pedidos).toHaveLength(1);
    expect(r.corpo.dados.proximoPedido).toBe(6);
    const novo = await chamar(pedidos, 'POST', { funcionarioId: '01', produtoId: 'P1' });
    expect(novo.corpo.item.numero).toBe(6);
  });

  it('importação vazia zera a numeração; formato inválido é recusado sem apagar nada', async () => {
    await func('01', 'Maria');
    expect((await chamar(importar, 'POST', {})).codigo).toBe(400);
    expect((await chamar(dados, 'GET')).corpo.funcionarios).toHaveLength(1);
    const r = await chamar(importar, 'POST', { funcionarios: [], produtos: [], pedidos: [] });
    expect(r.corpo.dados.proximoPedido).toBe(1);
  });
});
