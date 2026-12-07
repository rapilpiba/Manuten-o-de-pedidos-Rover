import { useState } from 'react';
import { useDados } from '../lib/dados.jsx';

/** Pede a chave de acesso (a mesma configurada em ROVER_CHAVE_ACESSO na Vercel). */
export function Acesso() {
  const dados = useDados();
  const [chave, setChave] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);

  async function entrar(evento) {
    evento.preventDefault();
    setEnviando(true);
    const { erro: falha } = await dados.definirChave(chave);
    setEnviando(false);
    setErro(falha || '');
  }

  return (
    <section>
      <div className="section-heading">
        <div>
          <p className="eyebrow">Acesso</p>
          <h2>Chave de acesso</h2>
          <p className="muted">Digite a chave para ver e lançar os pedidos deste servidor.</p>
        </div>
      </div>
      <form className="panel stack" onSubmit={entrar}>
        <label>
          Chave
          <input type="password" value={chave} onChange={(e) => setChave(e.target.value)} autoComplete="current-password" required />
        </label>
        <button className="button button-primary" disabled={enviando}>Entrar</button>
        {erro && <div className="notice notice-error" role="alert">{erro}</div>}
      </form>
    </section>
  );
}

/** Faixa de estado: sem conexão e migração dos dados antigos do aparelho. */
export function Faixa() {
  const dados = useDados();
  const [aviso, setAviso] = useState(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar() {
    setEnviando(true);
    const { erro } = await dados.enviarLocaisParaServidor();
    setEnviando(false);
    setAviso(erro ? { tipo: 'error', texto: erro } : { tipo: 'success', texto: 'Dados enviados para o servidor.' });
  }

  return (
    <>
      {dados.modo === 'remoto' && dados.conexao === 'offline' && (
        <div className="notice notice-error" role="alert">
          Sem conexão com o servidor. Você está vendo a última cópia; não dá para lançar ou alterar nada até a conexão voltar.
        </div>
      )}
      {dados.dadosLocais && (
        <div className="notice notice-info" role="status">
          Este aparelho tem {dados.dadosLocais.pedidos.length} pedido(s), {dados.dadosLocais.funcionarios.length} funcionário(s)
          e {dados.dadosLocais.produtos.length} produto(s) gravados do modo antigo, e o servidor está vazio.{' '}
          <button type="button" className="link-button" disabled={enviando} onClick={enviar}>
            Enviar para o servidor
          </button>{' '}
          <button type="button" className="link-button" onClick={dados.dispensarMigracao}>Agora não</button>
        </div>
      )}
      {aviso && <div className={`notice notice-${aviso.tipo}`}>{aviso.texto}</div>}
    </>
  );
}
