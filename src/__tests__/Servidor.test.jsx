import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../App.jsx';

/**
 * Modo servidor: com a API presente, o app usa o banco, pede a chave de
 * acesso e mostra o que a API devolve. O fetch aqui é simulado; o SQL é
 * testado em api/_lib/__tests__/api.test.js.
 */
let container;
let root;
let chamadas;

const servidorFalso = ({ chave = 'segredo', dados }) => vi.fn(async (url, opcoes = {}) => {
  chamadas.push(`${opcoes.method || 'GET'} ${url}`);
  const resposta = (status, json) => ({ ok: status < 400, status, json: async () => json });
  if (url === '/api/saude') return resposta(200, { ok: true });
  if (opcoes.headers?.['x-rover-chave'] !== chave) return resposta(401, { erro: 'Chave de acesso inválida.' });
  if (url === '/api/dados') return resposta(200, dados);
  if (url === '/api/pedidos' && opcoes.method === 'POST') {
    return resposta(201, { item: { id: 'p1', numero: 8, funcionarioId: '01', funcionarioNome: 'Maria', produtoId: 'P1', produtoNome: 'Pizza', precoCentavos: 4990, descricao: '', situacao: 'CONFIRMADO', criadoEm: new Date().toISOString(), canceladoEm: null, motivoCancelamento: null } });
  }
  if (url === '/api/cadastros') return resposta(409, { erro: 'Já existe um funcionário com este ID.' });
  return resposta(404, {});
});

const DADOS = {
  versao: 1,
  funcionarios: [{ id: '01', nome: 'Maria', ativo: true, criadoEm: '2026-01-01T00:00:00Z' }],
  produtos: [{ id: 'P1', nome: 'Pizza', precoCentavos: 4990, ativo: true, criadoEm: '2026-01-01T00:00:00Z' }],
  pedidos: [], proximoPedido: 8
};

beforeEach(() => {
  localStorage.clear();
  chamadas = [];
  container = document.createElement('div');
  document.body.appendChild(container);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function montar() {
  await act(async () => {
    root = createRoot(container);
    root.render(<App />);
  });
}
function digitar(el, valor) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  act(() => { setter.call(el, valor); el.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function enviar() {
  const form = container.querySelector('form.stack');
  await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
}

describe('modo servidor', () => {
  it('pede a chave, recusa a errada e carrega os dados com a certa', async () => {
    vi.stubGlobal('fetch', servidorFalso({ dados: DADOS }));
    await montar();
    expect(container.textContent).toContain('Chave de acesso');

    digitar(container.querySelector('input'), 'errada');
    await enviar();
    expect(container.textContent).toContain('Chave de acesso inválida.');

    digitar(container.querySelector('input'), 'segredo');
    await enviar();
    expect(container.textContent).not.toContain('Chave de acesso inválida.');
    const campos = container.querySelectorAll('form.stack input');
    digitar(campos[0], '1');
    digitar(campos[1], 'p1');
    expect(container.querySelector('.confirmation-card').textContent).toContain('Maria');
  });

  it('lança o pedido pela API e mostra o número que o servidor deu', async () => {
    localStorage.setItem('rover-chave-acesso', 'segredo');
    vi.stubGlobal('fetch', servidorFalso({ dados: DADOS }));
    await montar();
    const campos = container.querySelectorAll('form.stack input');
    digitar(campos[0], '01');
    digitar(campos[1], 'P1');
    await enviar();
    expect(container.textContent).toContain('Pedido 008 lançado');
    expect(chamadas).toContain('POST /api/pedidos');
  });

  it('mostra o erro do servidor ao cadastrar ID repetido', async () => {
    localStorage.setItem('rover-chave-acesso', 'segredo');
    vi.stubGlobal('fetch', servidorFalso({ dados: DADOS }));
    await montar();
    const botao = [...container.querySelectorAll('.sidebar nav button')].find((b) => b.textContent === 'Funcionários');
    await act(async () => { botao.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const inputs = container.querySelectorAll('form.stack input');
    digitar(inputs[0], '1');
    digitar(inputs[1], 'João');
    await enviar();
    expect(container.textContent).toContain('Já existe um funcionário com este ID.');
  });

  it('oferece enviar os dados antigos do aparelho quando o servidor está vazio', async () => {
    localStorage.setItem('rover-chave-acesso', 'segredo');
    localStorage.setItem('rover-pizzaria-dados', JSON.stringify({
      versao: 1, funcionarios: [{ id: '01', nome: 'Maria', ativo: true }], produtos: [], pedidos: []
    }));
    vi.stubGlobal('fetch', servidorFalso({ dados: { ...DADOS, funcionarios: [], produtos: [], proximoPedido: 1 } }));
    await montar();
    expect(container.textContent).toContain('Enviar para o servidor');
    expect(localStorage.getItem('rover-pizzaria-dados')).not.toBeNull();
  });

  it('sem API (dev/testes) continua funcionando em modo local', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })));
    await montar();
    expect(container.textContent).toContain('Novo pedido');
    expect(container.textContent).not.toContain('Chave de acesso');
  });
});
