import express from 'express';
import { authMiddleware } from '../middleware/auth';
import * as monitor from '../monitor/monitorService';
import * as glpi from '../monitor/glpiRegistroService';

// Monitor SAJMP (aba Monitoramento). O time do próprio painel usa e edita;
// o gestor (MANAGER) só visualiza.
const router = express.Router();
router.use(authMiddleware);

type Usuario = { userId: string; role: 'TEAM' | 'MANAGER' };
const usuario = (req: express.Request) => (req as any).user as Usuario;

const podeLer = (req: express.Request) => {
  const u = usuario(req);
  return u?.role === 'MANAGER' || u?.userId === req.params.teamId;
};
const podeEditar = (req: express.Request) => {
  const u = usuario(req);
  return u?.role === 'TEAM' && u.userId === req.params.teamId;
};

const leitura: express.RequestHandler = (req, res, next) => (podeLer(req) ? next() : res.status(403).json({ error: 'Sem acesso a este time.' }));
const edicao: express.RequestHandler = (req, res, next) => (podeEditar(req) ? next() : res.status(403).json({ error: 'Somente o time pode alterar o monitoramento.' }));

const tratar = (fn: (req: express.Request, res: express.Response) => Promise<any>): express.RequestHandler => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err: any) {
    console.error('[monitor]', err);
    res.status(500).json({ error: 'Erro no monitoramento: ' + (err?.message || 'erro interno') });
  }
};

const texto = (v: any, max = 120) => String(v || '').trim().slice(0, max);
const teamId = (req: express.Request) => String(req.params.teamId);

router.get('/:teamId/estado', leitura, tratar(async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ ...(await monitor.lerEstadoCompleto(teamId(req))), podeEditar: podeEditar(req) });
}));

router.get('/:teamId/casos', leitura, tratar(async (req, res) => {
  const r = await monitor.lerCasosDaVerificacao(teamId(req), String(req.query.verificacao || ''));
  res.set('Cache-Control', 'no-store').json(r || { colunas: [], linhas: [], quantidade: 0, executadoEm: null });
}));

router.get('/:teamId/historico', leitura, tratar(async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await monitor.lerHistorico(teamId(req), Number(req.query.dias) || 7));
}));

// Resultado de consultas rodadas no agente: avulsas (só mostram) ou do ciclo oficial (alertam no Teams)
router.post('/:teamId/resultados', edicao, tratar(async (req, res) => {
  const { origem, resultados, dono, responsavel } = req.body || {};
  if (!Array.isArray(resultados)) return res.status(400).json({ error: 'Resultados inválidos.' });
  const id = teamId(req);
  if (origem === 'monitor') {
    const config = await monitor.garantirConfig(id);
    const trava = await monitor.lerTrava(id, config.intervaloMin);
    if (!trava || trava.dono !== texto(dono, 200)) {
      return res.status(409).json({ error: 'Esta aba não está com o monitoramento ativo (outra pessoa assumiu?).' });
    }
    return res.json(await monitor.registrarCiclo(id, resultados, texto(responsavel) || trava.nome));
  }
  res.json({ resultados: await monitor.registrarConsultaAvulsa(id, resultados, texto(dono, 200), texto(responsavel)) });
}));

router.post('/:teamId/falha-conexao', edicao, tratar(async (req, res) => {
  const { responsavel, motivo } = req.body || {};
  res.json(await monitor.registrarFalhaConexao(teamId(req), texto(responsavel), texto(motivo, 300)));
}));

// Trava: só uma aba monitora por vez
router.post('/:teamId/trava/:acao', edicao, tratar(async (req, res) => {
  const id = teamId(req);
  const config = await monitor.garantirConfig(id);
  const dono = texto(req.body?.dono, 200);
  if (!dono) return res.status(400).json({ error: 'Identificação da aba ausente.' });
  switch (req.params.acao) {
    case 'iniciar': {
      const r = await monitor.iniciarTrava(id, config.intervaloMin, dono, texto(req.body?.nome) || 'Equipe', !!req.body?.assumir);
      return res.status(r.ok ? 200 : 409).json(r);
    }
    case 'sinal':
      return res.json(await monitor.sinalTrava(id, config.intervaloMin, dono));
    case 'liberar':
      await monitor.liberarTrava(id, dono);
      return res.json({ ok: true });
    default:
      return res.status(404).json({ error: 'Ação desconhecida.' });
  }
}));

router.post('/:teamId/testar-teams', edicao, tratar(async (req, res) => {
  if (!monitor.teamsConfigurado()) return res.status(503).json({ error: 'Webhook do Teams não configurado no servidor (variável MONITOR_TEAMS_WEBHOOK).' });
  const ok = await monitor.enviarTeams('Monitor SAJMP: mensagem de teste', [`Teste enviado pelo gestor por ${texto(req.body?.responsavel) || 'equipe'}.`], 'good');
  res.status(ok ? 200 : 502).json({ ok, error: ok ? undefined : 'O Teams não aceitou a mensagem. Confira o webhook.' });
}));

// ------------------------------------------------------------------ registro no GLPI
const dataValida = (v: any) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
const selecao = (v: any): glpi.Selecionado[] => (Array.isArray(v) ? v : [])
  .filter((s: any) => s && typeof s.verificacao === 'string' && typeof s.chave === 'string')
  .map((s: any) => ({ verificacao: s.verificacao, chave: s.chave }));

router.get('/:teamId/glpi/previa', leitura, tratar(async (req, res) => {
  const data = dataValida(req.query.data);
  if (!data) return res.status(400).json({ error: 'Data inválida (use AAAA-MM-DD).' });
  res.set('Cache-Control', 'no-store').json(await glpi.montarPrevia(teamId(req), data));
}));

router.post('/:teamId/glpi/descricao', edicao, tratar(async (req, res) => {
  const data = dataValida(req.body?.data);
  if (!data) return res.status(400).json({ error: 'Data inválida.' });
  res.json(await glpi.gerarDescricao(teamId(req), data, selecao(req.body?.selecionados), texto(req.body?.responsavel) || 'Equipe', req.body?.incluirMonitoramento !== false));
}));

router.post('/:teamId/glpi/n2', edicao, tratar(async (req, res) => {
  const itens = selecao(req.body?.itens);
  if (!itens.length) return res.status(400).json({ error: 'Nenhum caso selecionado.' });
  const n = await glpi.marcarN2(teamId(req), itens, texto(req.body?.por) || 'Equipe', texto(req.body?.chamado, 60), !!req.body?.desfazer);
  res.json({ ok: true, alterados: n });
}));

router.post('/:teamId/glpi/iniciar', edicao, tratar(async (req, res) => {
  const data = dataValida(req.body?.data);
  if (!data) return res.status(400).json({ error: 'Data inválida.' });
  const r = await glpi.iniciarRegistro(teamId(req), data, selecao(req.body?.selecionados), req.body?.incluirMonitoramento !== false,
    !!req.body?.soUm, texto(req.body?.por) || 'Equipe');
  res.status(r.ok ? 200 : 409).json(r.ok ? r : { error: r.erro });
}));

router.post('/:teamId/glpi/anotar', edicao, tratar(async (req, res) => {
  const data = dataValida(req.body?.data);
  const chamado = Number(req.body?.chamado);
  const tipo = req.body?.tipo === 'acao' ? 'acao' : 'monitoramento';
  if (!data || !Number.isInteger(chamado) || chamado <= 0) return res.status(400).json({ error: 'Dados do chamado inválidos.' });
  const g = req.body?.grupo;
  const grupo = tipo === 'acao' && g ? {
    verificacao: texto(g.verificacao, 300), lotacao: texto(g.lotacao, 300),
    casos: (Array.isArray(g.casos) ? g.casos : []).map((c: any) => ({ chave: String(c?.chave || ''), processo: String(c?.processo || '') })),
  } : undefined;
  await glpi.anotarChamado(teamId(req), data, tipo, chamado, texto(req.body?.por) || 'Equipe', grupo);
  res.json({ ok: true });
}));

router.post('/:teamId/glpi/finalizar', edicao, tratar(async (req, res) => {
  const data = dataValida(req.body?.data);
  if (!data) return res.status(400).json({ error: 'Data inválida.' });
  await glpi.finalizarRegistro(teamId(req), data);
  res.json({ ok: true });
}));

router.put('/:teamId/verificacoes/:id', edicao, tratar(async (req, res) => {
  const r = await monitor.atualizarVerificacao(teamId(req), String(req.params.id), req.body || {});
  res.status(r.count ? 200 : 404).json({ ok: !!r.count });
}));

router.put('/:teamId/config', edicao, tratar(async (req, res) => {
  await monitor.atualizarConfig(teamId(req), req.body || {});
  res.json({ ok: true });
}));

export default router;
