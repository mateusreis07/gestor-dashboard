import express from 'express';
import { put, list } from '@vercel/blob';
import { authMiddleware } from '../middleware/auth';

// Publica os indicadores no Vercel Blob lido pelo painel público (indicadores-mppa.vercel.app).
// Mesmos caminhos e formato que o projeto "indicadores" usava, então o painel público não muda.
const router = express.Router();

const PAINEIS_SIGPA = ['documentosEmitidos', 'novosExtrajudiciais', 'movimentosTaxonomicos', 'evolucaoPeticionamento'];

// Token do Blob lido pelo painel público. O nome depende do prefixo escolhido ao conectar o
// Storage na Vercel (padrão BLOB_; neste projeto foi conectado com o prefixo BLOB_MPPA_).
const blobToken = () => process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_MPPA_READ_WRITE_TOKEN;

const blobOptions = () => ({
  access: 'public' as const,
  allowOverwrite: true,
  token: blobToken(),
  contentType: 'application/json',
  cacheControlMaxAge: 60
});

const semToken = (res: express.Response) => {
  if (blobToken()) return false;
  res.status(503).json({ error: 'Publicação não configurada no servidor (variável BLOB_READ_WRITE_TOKEN ou BLOB_MPPA_READ_WRITE_TOKEN).' });
  return true;
};

const publicadoPor = (req: express.Request) => (req as any).user?.userId || 'gestor';

// Snapshot de um mês: snapshot/meses/YYYY-MM.json + índice de meses + arquivo legado (mês mais recente)
router.post('/publicar', authMiddleware, async (req, res) => {
  if (semToken(res)) return;
  try {
    const { dados, periodo } = req.body || {};
    const ano = Number(periodo?.ano);
    const mes = Number(periodo?.mes);
    if (!dados || !ano || !mes || mes < 1 || mes > 12) {
      return res.status(400).json({ error: 'Dados e período válidos são obrigatórios' });
    }
    const chave = `${ano}-${String(mes).padStart(2, '0')}`;
    const snapshot = { periodo: { ano, mes }, publicadoEm: new Date().toISOString(), publicadoPor: publicadoPor(req), dados };

    const { url } = await put(`snapshot/meses/${chave}.json`, JSON.stringify(snapshot), blobOptions());

    // Reconstrói o índice de meses publicados a partir dos arquivos existentes
    const meses: { ano: number; mes: number; chave: string; atualizadoEm: string }[] = [];
    let cursor: string | undefined;
    do {
      const result = await list({ prefix: 'snapshot/meses/', cursor, token: blobToken() });
      for (const blob of result.blobs) {
        const match = blob.pathname.match(/(\d{4})-(\d{2})\.json$/);
        if (!match) continue;
        const atualizadoEm = match[0] === `${chave}.json` ? snapshot.publicadoEm : new Date(blob.uploadedAt).toISOString();
        meses.push({ ano: Number(match[1]), mes: Number(match[2]), chave: `${match[1]}-${match[2]}`, atualizadoEm });
      }
      cursor = result.hasMore ? result.cursor : undefined;
    } while (cursor);
    if (!meses.some(m => m.chave === chave)) meses.push({ ano, mes, chave, atualizadoEm: snapshot.publicadoEm });
    meses.sort((a, b) => b.chave.localeCompare(a.chave));

    await put('snapshot/indice.json', JSON.stringify({ atualizadoEm: snapshot.publicadoEm, meses }), blobOptions());
    if (meses[0].chave === chave) {
      await put('snapshot/dados-publicos.json', JSON.stringify(snapshot), blobOptions());
    }

    console.log(`[PUBLICAR] Indicadores de ${chave} publicados: ${url}`);
    res.json({ success: true, url, publicadoEm: snapshot.publicadoEm, chave });
  } catch (error) {
    console.error('Erro ao publicar indicadores:', error);
    res.status(500).json({ error: 'Erro ao publicar os dados no painel público' });
  }
});

// Evolução Total de um painel do SIGPA: snapshot/evolucao-sigpa/<painel>.json
router.post('/publicar/evolucao-sigpa/:painel', authMiddleware, async (req, res) => {
  if (semToken(res)) return;
  const painel = String(req.params.painel);
  if (!PAINEIS_SIGPA.includes(painel)) return res.status(400).json({ error: 'Painel inválido' });
  try {
    const { implantacao, ate, dados } = req.body || {};
    if (!implantacao || !ate?.ano || !ate?.mes || !Array.isArray(dados)) {
      return res.status(400).json({ error: 'Dados da evolução incompletos' });
    }
    const snapshot = { painel, implantacao, ate, publicadoEm: new Date().toISOString(), publicadoPor: publicadoPor(req), dados };
    const { url } = await put(`snapshot/evolucao-sigpa/${painel}.json`, JSON.stringify(snapshot), blobOptions());
    console.log(`[PUBLICAR] Evolução total SIGPA (${painel}) publicada: ${url}`);
    res.json({ success: true, url, publicadoEm: snapshot.publicadoEm });
  } catch (error) {
    console.error(`Erro ao publicar evolução SIGPA (${painel}):`, error);
    res.status(500).json({ error: 'Erro ao publicar a evolução total do SIGPA' });
  }
});

export default router;
