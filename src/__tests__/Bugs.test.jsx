import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../App.jsx';
import { chaveId, lerPreco } from '../lib/format.js';
import { filtrarPedidos } from '../lib/dados.jsx';

let container;
let root;

beforeEach(async () => {
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => {
    root = createRoot(container);
    root.render(<App />);
  });
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

function digitar(el, valor) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  act(() => {
    setter.call(el, valor);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function irPara(nome) {
  const botao = [...container.querySelectorAll('.sidebar nav button')].find((b) => b.textContent === nome);
  act(() => { botao.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}
async function enviar() {
  const form = container.querySelector('form.stack');
  await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
}
async function cadastrar(secao, campos) {
  irPara(secao);
  const inputs = container.querySelectorAll('form.stack input');
  digitar(inputs[0], campos.id);
  digitar(inputs[1], campos.nome);
  if (campos.preco !== undefined) digitar(inputs[2], campos.preco);
  await enviar();
}

describe('ID repetido com zeros à esquerda', () => {
  it('chaveId trata 01, 1 e 001 como o mesmo ID; texto ignora maiúsculas', async () => {
    expect(chaveId('01')).toBe(chaveId('1'));
    expect(chaveId('001')).toBe(chaveId(' 1 '));
    expect(chaveId('0')).toBe(chaveId('00'));
    expect(chaveId('10')).not.toBe(chaveId('1'));
    expect(chaveId('P1')).toBe(chaveId('p1'));
    expect(chaveId('P01')).not.toBe(chaveId('P1'));
  });

  it('recusa funcionário 1 quando já existe 01', async () => {
    await cadastrar('Funcionários', { id: '01', nome: 'Maria' });
    await cadastrar('Funcionários', { id: '1', nome: 'João' });
    expect(container.textContent).toContain('Já existe um funcionário com este ID.');
    expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
  });

  it('recusa produto 1 quando já existe 01', async () => {
    await cadastrar('Produtos', { id: '01', nome: 'Pizza', preco: '10,00' });
    await cadastrar('Produtos', { id: '1', nome: 'Outra', preco: '12,00' });
    expect(container.textContent).toContain('Já existe um produto com este ID.');
    expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
  });

  it('digitar 1 no pedido encontra o funcionário 01', async () => {
    await cadastrar('Funcionários', { id: '01', nome: 'Maria' });
    await cadastrar('Produtos', { id: 'P1', nome: 'Pizza', preco: '10,00' });
    irPara('Novo pedido');
    const campos = container.querySelectorAll('form.stack input');
    digitar(campos[0], '1');
    digitar(campos[1], 'p1');
    expect(container.querySelector('.confirmation-card').textContent).toContain('Maria');
  });

  it('filtro do histórico por ID: 1 acha 01, mas não 14', async () => {
    const base = { produtoId: 'P1', produtoNome: 'Pizza', precoCentavos: 1, situacao: 'CONFIRMADO', criadoEm: '2026-01-01T12:00:00Z' };
    const pedidos = [
      { ...base, id: 'a', numero: 1, funcionarioId: '01', funcionarioNome: 'Maria' },
      { ...base, id: 'b', numero: 2, funcionarioId: '14', funcionarioNome: 'Zeca' }
    ];
    expect(filtrarPedidos(pedidos, { funcionario: '1' }).map((p) => p.id)).toEqual(['a']);
  });
});

describe('outros bugs', () => {
  it('editar em Funcionários e trocar para Produtos não carrega o formulário junto', async () => {
    await cadastrar('Funcionários', { id: '01', nome: 'Maria' });
    const editar = [...container.querySelectorAll('.link-button')].find((b) => b.textContent === 'Editar');
    act(() => { editar.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    irPara('Produtos');
    const inputs = container.querySelectorAll('form.stack input');
    expect(inputs[0].value).toBe('');
    expect(container.querySelector('form.stack h3').textContent).toBe('Novo cadastro');
  });

  it('dois envios seguidos do pedido não derrubam a tela', async () => {
    await cadastrar('Funcionários', { id: '01', nome: 'Maria' });
    await cadastrar('Produtos', { id: 'P1', nome: 'Pizza', preco: '10,00' });
    irPara('Novo pedido');
    const campos = container.querySelectorAll('form.stack input');
    digitar(campos[0], '01');
    digitar(campos[1], 'P1');
    const form = container.querySelector('form.stack');
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.textContent).not.toContain('Algo deu errado');
    // O segundo envio é ignorado: um pedido só.
    irPara('Histórico');
    expect(container.querySelectorAll('.history-table tbody td:first-child strong')).toHaveLength(1);
  });

  it('preço aceita só números (sem notação científica ou hexadecimal)', async () => {
    for (const v of ['1e3', '0x10', '1e-2', 'Infinity']) expect(lerPreco(v)).toBeNull();
    expect(lerPreco('49,90')).toBe(4990);
    expect(lerPreco('0,5')).toBe(50);
  });
});
