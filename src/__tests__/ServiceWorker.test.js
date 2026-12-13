// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/** Carrega public/sw.js com um `self` falso e devolve os ouvintes registrados. */
function carregarSw() {
  const ouvintes = {};
  const self = {
    location: { origin: 'https://app.exemplo' },
    addEventListener: (nome, fn) => { ouvintes[nome] = fn; },
    skipWaiting: () => {},
    clients: { claim: () => {} }
  };
  const caches = { match: () => Promise.resolve(undefined), open: () => Promise.resolve({ put() {} }), keys: () => Promise.resolve([]) };
  new Function('self', 'caches', 'fetch', readFileSync('public/sw.js', 'utf8'))(self, caches, () => Promise.resolve({ ok: false }));
  return ouvintes;
}

function requisicao(caminho, metodo = 'GET') {
  const usadas = { respondeu: false };
  const evento = {
    request: { method: metodo, url: `https://app.exemplo${caminho}`, mode: 'cors' },
    respondWith: () => { usadas.respondeu = true; }
  };
  return { evento, usadas };
}

describe('service worker', () => {
  it('nunca intercepta a API: dados do banco vêm sempre da rede', () => {
    const { fetch: aoBuscar } = carregarSw();
    for (const caminho of ['/api/dados', '/api/saude', '/api/pedidos']) {
      const { evento, usadas } = requisicao(caminho);
      aoBuscar(evento);
      expect(usadas.respondeu, caminho).toBe(false);
    }
  });

  it('continua guardando os arquivos do próprio app', () => {
    const { fetch: aoBuscar } = carregarSw();
    const { evento, usadas } = requisicao('/assets/index-abc123.js');
    aoBuscar(evento);
    expect(usadas.respondeu).toBe(true);
  });

  it('usa um nome de cache novo, para descartar a cópia antiga de /api', () => {
    expect(readFileSync('public/sw.js', 'utf8')).not.toContain("'rover-pizzaria-v1'");
  });
});
