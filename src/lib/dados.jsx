import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  carregar, salvar, migrar, novoId, VERSAO, CHAVE_CACHE, lerModoSalvo, gravarModoRemoto,
  removerDadosLocais, temDados
} from './storage.js';
import * as servidor from './servidor.js';
import { lerPreco, limiteDoDia, chaveId } from './format.js';

const DadosContext = createContext(null);

/**
 * Regras do modo local (sem servidor): o mesmo que o banco faz no modo remoto.
 * Função pura: recebe o estado e a operação, devolve { erro } ou { proximo, pedido? }.
 */
function reduzirLocal(atual, op) {
  switch (op.tipo) {
    case 'cadastro': {
      const { campo, entrada, idOriginal } = op;
      const id = String(entrada.id).trim();
      const nome = String(entrada.nome).trim();
      const conflito = atual[campo].some((x) => chaveId(x.id) === chaveId(id) && x.id !== idOriginal);
      if (conflito) {
        return { erro: campo === 'funcionarios' ? 'Já existe um funcionário com este ID.' : 'Já existe um produto com este ID.' };
      }
      const ativo = entrada.ativo !== false;
      const extra = campo === 'produtos' ? { precoCentavos: lerPreco(entrada.preco) } : {};
      if (idOriginal) {
        return {
          proximo: {
            ...atual,
            [campo]: atual[campo].map((x) => (x.id === idOriginal ? { ...x, id, nome, ativo, ...extra } : x))
          }
        };
      }
      return {
        proximo: {
          ...atual,
          [campo]: [...atual[campo], { id, nome, ativo, ...extra, criadoEm: new Date().toISOString() }]
        }
      };
    }
    case 'alternar':
      return {
        proximo: {
          ...atual,
          [op.campo]: atual[op.campo].map((x) => (x.id === op.id ? { ...x, ativo: !x.ativo } : x))
        }
      };
    case 'lancar': {
      const { funcionarioId, produtoId, descricao } = op.entrada;
      const funcionario = atual.funcionarios.find((f) => chaveId(f.id) === chaveId(funcionarioId) && f.ativo);
      const produto = atual.produtos.find((p) => chaveId(p.id) === chaveId(produtoId) && p.ativo);
      if (!funcionario || !produto) return { erro: 'Funcionário ou produto inexistente ou inativo.' };
      const pedido = {
        id: novoId(),
        numero: atual.proximoPedido,
        funcionarioId: funcionario.id,
        funcionarioNome: funcionario.nome,
        produtoId: produto.id,
        produtoNome: produto.nome,
        precoCentavos: produto.precoCentavos,
        descricao: String(descricao || '').trim().slice(0, 500),
        situacao: 'CONFIRMADO',
        criadoEm: new Date().toISOString(),
        canceladoEm: null,
        motivoCancelamento: null
      };
      return { pedido, proximo: { ...atual, pedidos: [...atual.pedidos, pedido], proximoPedido: atual.proximoPedido + 1 } };
    }
    case 'cancelar':
      return {
        proximo: {
          ...atual,
          pedidos: atual.pedidos.map((p) => (
            p.id === op.id && p.situacao === 'CONFIRMADO'
              ? {
                ...p,
                situacao: 'CANCELADO',
                canceladoEm: new Date().toISOString(),
                motivoCancelamento: String(op.motivo || '').trim() || null
              }
              : p
          ))
        }
      };
    case 'substituir':
      return { proximo: migrar(op.novos) };
    default:
      return { erro: 'Operação desconhecida.' };
  }
}

const INTERVALO_ATUALIZACAO = 15_000;

export function DadosProvider({ children }) {
  const modoInicial = lerModoSalvo() === 'remoto' ? 'remoto' : 'local';
  const [dados, setDados] = useState(() => carregar(modoInicial === 'remoto' ? CHAVE_CACHE : undefined));
  const [modo, setModo] = useState(modoInicial);
  // 'ok' | 'offline' (servidor inalcançável) | 'chave' (precisa da chave de acesso)
  const [conexao, setConexao] = useState('ok');
  const [dadosLocais, setDadosLocais] = useState(null);
  const [erroGravacao, setErroGravacao] = useState('');
  const primeiraCarga = useRef(true);

  // Estado síncrono: as ações calculam o resultado aqui, e não dentro de
  // setDados (o React pode adiar essa função; o retorno saía vazio quando havia
  // dois envios seguidos).
  const dadosRef = useRef(dados);
  const modoRef = useRef(modoInicial);
  const emVoo = useRef(0);
  const aplicar = useCallback((proximo) => {
    dadosRef.current = proximo;
    setDados(proximo);
  }, []);

  // Toda ação espera a verificação inicial (existe servidor?) terminar.
  const inicio = useRef(null);
  if (!inicio.current) {
    let liberar;
    const promessa = new Promise((resolve) => { liberar = resolve; });
    inicio.current = { promessa, liberar };
  }

  // Modo local: grava no aparelho e avisa se falhar. Modo remoto: só mantém uma
  // cópia para abrir sem internet (falha nela não é grave).
  useEffect(() => {
    if (primeiraCarga.current) {
      primeiraCarga.current = false;
      return;
    }
    const gravou = salvar(dados, modo === 'remoto' ? CHAVE_CACHE : undefined);
    setErroGravacao(gravou || modo === 'remoto'
      ? ''
      : 'Não foi possível gravar neste aparelho. Exporte uma cópia agora mesmo.');
  }, [dados, modo]);

  const carregarDoServidor = useCallback(async () => {
    const r = await servidor.carregarTudo();
    if (r.semChave) { setConexao('chave'); return null; }
    if (r.offline) { setConexao('offline'); return null; }
    const novos = migrar(r.dados);
    if (emVoo.current === 0) aplicar(novos);
    setConexao('ok');
    return novos;
  }, [aplicar]);

  useEffect(() => {
    let vivo = true;
    (async () => {
      const temServidor = await servidor.existe();
      if (!vivo) return;
      if (temServidor) {
        gravarModoRemoto();
        modoRef.current = 'remoto';
        setModo('remoto');
        const doServidor = await carregarDoServidor();
        const locais = carregar();
        if (vivo && doServidor && !temDados(doServidor) && temDados(locais)) setDadosLocais(locais);
      } else if (lerModoSalvo() === 'remoto') {
        setConexao('offline'); // aparelho que já usou o servidor, agora sem rede
      }
    })().finally(() => inicio.current.liberar());
    return () => { vivo = false; };
  }, [carregarDoServidor]);

  // Vê o que outros aparelhos lançaram: ao voltar para a aba e de tempos em tempos.
  useEffect(() => {
    if (modo !== 'remoto' || conexao === 'chave') return undefined;
    const atualizar = () => { if (document.visibilityState !== 'hidden') carregarDoServidor(); };
    const timer = setInterval(atualizar, INTERVALO_ATUALIZACAO);
    document.addEventListener('visibilitychange', atualizar);
    window.addEventListener('online', atualizar);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', atualizar);
      window.removeEventListener('online', atualizar);
    };
  }, [modo, conexao, carregarDoServidor]);

  const acoes = useMemo(() => {
    async function executar(op) {
      await inicio.current.promessa;
      if (modoRef.current === 'local') {
        const r = reduzirLocal(dadosRef.current, op);
        if (r.erro) return { erro: r.erro };
        aplicar(r.proximo);
        return r.pedido ? { pedido: r.pedido } : {};
      }
      emVoo.current += 1;
      try {
        const r = await servidor.executar(op);
        if (r.erro) {
          if (r.semChave) setConexao('chave');
          return { erro: r.erro };
        }
        aplicar(r.mutar(dadosRef.current));
        setConexao('ok');
        return { pedido: r.pedido, descartados: r.descartados };
      } finally {
        emVoo.current -= 1;
      }
    }

    function salvarCadastro(campo, entrada, idOriginal) {
      const id = String(entrada.id || '').trim();
      const nome = String(entrada.nome || '').trim();
      if (!id || !nome) return { erro: 'Informe ID e nome.' };
      if (campo === 'produtos' && lerPreco(entrada.preco) === null) {
        return { erro: 'Informe um preço válido (ex.: 49,90).' };
      }
      return executar({ tipo: 'cadastro', campo, entrada: { ...entrada, id, nome }, idOriginal });
    }

    return {
      salvarFuncionario: (entrada, idOriginal) => salvarCadastro('funcionarios', entrada, idOriginal),
      salvarProduto: (entrada, idOriginal) => salvarCadastro('produtos', entrada, idOriginal),

      alternarAtivo(tipo, id) {
        return executar({ tipo: 'alternar', campo: tipo === 'funcionarios' ? 'funcionarios' : 'produtos', id });
      },

      /**
       * REGRA DE AUDITORIA: o pedido guarda uma cópia do nome e do preço válidos
       * agora. Renomear o funcionário ou reprecificar o produto depois não pode
       * alterar nenhum pedido já lançado.
       */
      lancarPedido: (entrada) => executar({ tipo: 'lancar', entrada }),

      cancelarPedido: (id, motivo) => executar({ tipo: 'cancelar', id, motivo }),

      substituirTudo: (novos) => executar({ tipo: 'substituir', novos }),

      /** Leva os dados antigos deste aparelho para o servidor (uma vez). */
      async enviarLocaisParaServidor() {
        const locais = carregar();
        const r = await executar({ tipo: 'substituir', novos: locais });
        if (!r.erro) {
          removerDadosLocais();
          setDadosLocais(null);
        }
        return r;
      },

      async definirChave(valor) {
        servidor.gravarChave(valor);
        const r = await servidor.carregarTudo();
        if (r.semChave) return { erro: 'Chave de acesso inválida.' };
        if (r.offline) return { erro: 'Sem conexão com o servidor.' };
        aplicar(migrar(r.dados));
        setConexao('ok');
        return {};
      },

      dispensarMigracao: () => setDadosLocais(null)
    };
  }, [aplicar]);

  const valor = useMemo(() => ({
    ...dados,
    ...acoes,
    erroGravacao,
    modo,
    conexao,
    dadosLocais,
    funcionariosAtivos: dados.funcionarios.filter((f) => f.ativo),
    produtosAtivos: dados.produtos.filter((p) => p.ativo),
    versao: VERSAO
  }), [dados, acoes, erroGravacao, modo, conexao, dadosLocais]);

  return <DadosContext.Provider value={valor}>{children}</DadosContext.Provider>;
}

export function useDados() {
  const contexto = useContext(DadosContext);
  if (!contexto) throw new Error('useDados precisa estar dentro de DadosProvider.');
  return contexto;
}

/**
 * O ID casa por igualdade; o nome casa por trecho.
 *
 * Antes o ID também casava por trecho, e "14".includes("1") é verdadeiro: uma
 * busca pelo funcionário 1 trazia os pedidos do funcionário 14. Em nome,
 * procurar por trecho é o esperado (digitar "ry" acha "ryan"); em ID, não —
 * 1 e 14 são pessoas diferentes.
 */
function combinaFuncionario(pedido, busca) {
  if (chaveId(pedido.funcionarioId) === chaveId(busca)) return true;
  return pedido.funcionarioNome.toLowerCase().includes(busca);
}

/** Filtra pedidos por funcionário, período e situação. */
export function filtrarPedidos(pedidos, filtros) {
  const busca = String(filtros.funcionario || '').trim().toLowerCase();
  const de = filtros.de ? limiteDoDia(filtros.de, 'inicio') : null;
  const ate = filtros.ate ? limiteDoDia(filtros.ate, 'fim') : null;

  return pedidos
    .filter((p) => {
      if (busca && !combinaFuncionario(p, busca)) return false;
      const momento = new Date(p.criadoEm).getTime();
      if (de !== null && momento < de) return false;
      if (ate !== null && momento > ate) return false;
      if (filtros.situacao && p.situacao !== filtros.situacao) return false;
      return true;
    })
    .sort((a, b) => (a.criadoEm < b.criadoEm ? 1 : -1));
}

export function resumir(pedidos) {
  let confirmados = 0;
  let centavos = 0;
  for (const p of pedidos) {
    if (p.situacao === 'CONFIRMADO') {
      confirmados += 1;
      centavos += p.precoCentavos;
    }
  }
  return { total: pedidos.length, confirmados, cancelados: pedidos.length - confirmados, centavos };
}