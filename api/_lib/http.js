import { timingSafeEqual } from 'node:crypto';

function iguais(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Envolve uma rota: confere o método, a chave de acesso e converte qualquer
 * exceção em resposta JSON (sem vazar detalhes do banco para o navegador).
 *
 * A chave vem de ROVER_CHAVE_ACESSO. Sem ela configurada a API se recusa a
 * responder: um endereço público sem proteção exporia todos os pedidos.
 */
export function rota(metodos, tratador) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!metodos.includes(req.method)) {
        res.setHeader('Allow', metodos.join(', '));
        return res.status(405).json({ erro: 'Método não permitido.' });
      }
      const chave = process.env.ROVER_CHAVE_ACESSO;
      if (!chave) {
        return res.status(503).json({ erro: 'Servidor sem ROVER_CHAVE_ACESSO configurada.' });
      }
      if (!iguais(req.headers['x-rover-chave'] || '', chave)) {
        return res.status(401).json({ erro: 'Chave de acesso inválida.' });
      }
      return await tratador(req, res);
    } catch (erro) {
      console.error('[api]', req.method, req.url, erro);
      return res.status(500).json({ erro: 'Erro no servidor. Tente de novo.' });
    }
  };
}

export function corpo(req) {
  const bruto = req.body;
  if (bruto && typeof bruto === 'object') return bruto;
  try { return JSON.parse(bruto || '{}'); } catch { return {}; }
}

export const ehViolacaoDeUnico = (erro) => erro?.code === '23505';
