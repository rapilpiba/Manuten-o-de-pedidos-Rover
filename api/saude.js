// Não exige chave nem toca no banco: só diz ao app que a API existe.
export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ ok: true });
}
