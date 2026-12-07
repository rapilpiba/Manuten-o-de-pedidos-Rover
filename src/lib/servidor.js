/**
 * Cliente da API (Vercel Functions + Postgres). Cada operação devolve
 * { erro } ou { mutar, pedido? }, onde `mutar` aplica o resultado no estado
 * mais recente da tela.
 */
const CHAVE_ACESSO = 'rover-chave-acesso';

export function lerChave() {
  try { return localStorage.getItem(CHAVE_ACESSO) || ''; } catch { return ''; }
}
export function gravarChave(valor) {
  try { localStorage.setItem(CHAVE_ACESSO, String(valor).trim()); } catch { /* sem armazenamento */ }
}

async function chamar(metodo, caminho, corpo) {
  let resposta;
  try {
    resposta = await fetch(caminho, {
      method: metodo,
      cache: 'no-store',
      headers: { 'content-type': 'application/json', 'x-rover-chave': lerChave() },
      body: corpo === undefined ? undefined : JSON.stringify(corpo)
    });
  } catch {
    return { offline: true };
  }
  let json = null;
  try { json = await resposta.json(); } catch { /* corpo vazio ou HTML */ }
  return { status: resposta.status, json };
}

/** A API existe neste endereço? (No `vite dev` e nos testes, não.) */
export async function existe() {
  try {
    const r = await fetch('/api/saude', { cache: 'no-store' });
    if (!r.ok) return false;
    return (await r.json()).ok === true;
  } catch {
    return false;
  }
}

export async function carregarTudo() {
  const r = await chamar('GET', '/api/dados');
  if (r.offline) return { offline: true };
  if (r.status === 401) return { semChave: true };
  if (r.status !== 200 || !r.json) return { offline: true };
  return { dados: r.json };
}

function falha(r) {
  if (r.offline) return { erro: 'Sem conexão com o servidor. Tente de novo.' };
  if (r.status === 401) return { erro: 'Chave de acesso inválida.', semChave: true };
  return { erro: r.json?.erro || 'Erro no servidor. Tente de novo.' };
}

const trocar = (campo, item) => (atual) => ({
  ...atual,
  [campo]: atual[campo].map((x) => (x.id === item.id ? item : x))
});

export async function executar(op) {
  switch (op.tipo) {
    case 'cadastro': {
      const r = await chamar('POST', '/api/cadastros', { ...op.entrada, tipo: op.campo, idOriginal: op.idOriginal || undefined });
      if (r.status !== 200) return falha(r);
      const item = r.json.item;
      return {
        mutar: (atual) => (op.idOriginal
          ? { ...atual, [op.campo]: atual[op.campo].map((x) => (x.id === op.idOriginal ? item : x)) }
          : { ...atual, [op.campo]: [...atual[op.campo], item] })
      };
    }
    case 'alternar': {
      const r = await chamar('PATCH', '/api/cadastros', { tipo: op.campo, id: op.id });
      if (r.status !== 200) return falha(r);
      return { mutar: trocar(op.campo, r.json.item) };
    }
    case 'lancar': {
      const r = await chamar('POST', '/api/pedidos', op.entrada);
      if (r.status !== 201) return falha(r);
      const pedido = r.json.item;
      return {
        pedido,
        mutar: (atual) => ({
          ...atual,
          pedidos: [...atual.pedidos, pedido],
          proximoPedido: Math.max(atual.proximoPedido, pedido.numero + 1)
        })
      };
    }
    case 'cancelar': {
      const r = await chamar('PATCH', '/api/pedidos', { id: op.id, motivo: op.motivo });
      if (r.status !== 200) return falha(r);
      return { mutar: trocar('pedidos', r.json.item) };
    }
    case 'substituir': {
      const r = await chamar('POST', '/api/importar', op.novos);
      if (r.status !== 200) return falha(r);
      return { descartados: r.json.descartados, mutar: () => r.json.dados };
    }
    default:
      return { erro: 'Operação desconhecida.' };
  }
}
