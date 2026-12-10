// Monitor SAJMP no gestor: lógica portada do monitor original em Python (monitor_sajmp.py).
// As consultas rodam no agente local (VPN) a partir da aba do gestor; aqui ficam as regras:
// avaliação dos limites, histórico, estado dos alertas, acompanhamento dos casos, trava de
// quem está monitorando e os alertas no Teams (o webhook fica só no servidor).
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { CONFIG_INICIAL, VERIFICACOES_INICIAIS } from './seed';

const FUSO = 'America/Belem';
const MAX_LINHAS = 500;      // linhas guardadas por verificação para "Ver casos"
const MAX_DETALHES = 200;    // linhas guardadas por verificação em alerta (análise posterior)

export type ResultadoConsulta = {
  nome: string;
  colunas: string[];
  linhas: Record<string, any>[];
  quantidade: number | null;
  erro: string;
  duracaoMs: number;
  executadoEm?: string;
  // casos extraídos de TODAS as linhas (para o acompanhamento), mesmo quando "linhas" vem cortado
  casos?: { chave: string; lotacao: string; processo: string; dataCaso?: string | null }[];
};

type Verif = Awaited<ReturnType<typeof listarVerificacoes>>[number];

// ------------------------------------------------------------------ datas no fuso de Belém
const partes = (d: Date) => Object.fromEntries(
  new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(d).map(p => [p.type, p.value])
);
const fmtHora = (d: Date) => { const p = partes(d); return `${p.hour}:${p.minute}`; };
const fmtDiaHora = (d: Date) => { const p = partes(d); return `${p.day}/${p.month} ${p.hour}:${p.minute}`; };
const diaIso = (d: Date) => { const p = partes(d); return `${p.year}-${p.month}-${p.day}`; };
const duracao = (de: Date, ate: Date) => {
  const mins = Math.max(0, Math.floor((ate.getTime() - de.getTime()) / 60000));
  return `${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, '0')}`;
};

// ------------------------------------------------------------------ configuração (com carga inicial)
export const garantirConfig = async (teamId: string) => {
  const existente = await prisma.monitorConfig.findUnique({ where: { teamId } });
  if (existente) return existente;
  await prisma.monitorVerificacao.createMany({
    data: VERIFICACOES_INICIAIS.map(v => ({ teamId, ...v, camposAlerta: v.camposAlerta ?? undefined, registroGlpi: v.registroGlpi ?? undefined })),
    skipDuplicates: true,
  });
  return prisma.monitorConfig.upsert({
    where: { teamId },
    create: { teamId, intervaloMin: CONFIG_INICIAL.intervaloMin, horario: CONFIG_INICIAL.horario, glpi: CONFIG_INICIAL.glpi, estado: {} },
    update: {},
  });
};

export const listarVerificacoes = (teamId: string) =>
  prisma.monitorVerificacao.findMany({ where: { teamId }, orderBy: { ordem: 'asc' } });

export const avaliar = (v: { limite: number; tipoLimite: string }, qtd: number) => {
  if (v.tipoLimite === 'minimo') return qtd < v.limite ? 'ALERTA' : 'OK';
  return qtd >= v.limite ? 'ALERTA' : 'OK';
};

export const descreverCondicao = (v: { limite: number; tipoLimite: string }) =>
  v.tipoLimite === 'minimo' ? `Alerta quando vier menos de ${v.limite}` : `Alerta a partir de ${v.limite} caso(s)`;

// ------------------------------------------------------------------ trava (quem está monitorando)
const validadeTravaMin = (intervaloMin: number) => Math.max(2 * intervaloMin, 20);

export const lerTrava = async (teamId: string, intervaloMin: number) => {
  const t = await prisma.monitorTrava.findUnique({ where: { teamId } });
  if (!t) return null;
  if (Date.now() - t.sinal.getTime() > validadeTravaMin(intervaloMin) * 60000) return null;
  return t;
};

export const iniciarTrava = async (teamId: string, intervaloMin: number, dono: string, nome: string, assumir: boolean) => {
  const atual = await lerTrava(teamId, intervaloMin);
  if (atual && atual.dono !== dono && !assumir) return { ok: false as const, ocupado: atual };
  const agora = new Date();
  const desde = atual && atual.dono === dono ? atual.desde : agora;
  const trava = await prisma.monitorTrava.upsert({
    where: { teamId },
    create: { teamId, dono, nome, desde, sinal: agora },
    update: { dono, nome, desde, sinal: agora },
  });
  return { ok: true as const, trava, assumidoDe: atual && atual.dono !== dono ? atual : null };
};

// Renova a trava; se outra aba assumiu, avisa para esta parar
export const sinalTrava = async (teamId: string, intervaloMin: number, dono: string) => {
  const atual = await lerTrava(teamId, intervaloMin);
  if (atual && atual.dono !== dono) return { ok: false, perdeu: true, trava: atual };
  if (!atual) return { ok: false, perdeu: true, trava: null };
  const trava = await prisma.monitorTrava.update({ where: { teamId }, data: { sinal: new Date() } });
  return { ok: true, perdeu: false, trava };
};

export const liberarTrava = async (teamId: string, dono: string) => {
  await prisma.monitorTrava.deleteMany({ where: { teamId, dono } });
};

// ------------------------------------------------------------------ Teams
export const teamsConfigurado = () => !!process.env.MONITOR_TEAMS_WEBHOOK;

export const enviarTeams = async (titulo: string, linhasTexto: string[], cor: 'attention' | 'good' = 'attention') => {
  const url = process.env.MONITOR_TEAMS_WEBHOOK;
  if (!url) {
    console.warn('[monitor] Sem MONITOR_TEAMS_WEBHOOK: alerta só na tela.');
    return false;
  }
  const textos = linhasTexto.filter(Boolean);
  const cartao = {
    type: 'message',
    summary: titulo,
    text: titulo,
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive',
      content: {
        $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
        type: 'AdaptiveCard', version: '1.4',
        fallbackText: [titulo, ...textos].join('\n'),
        body: [
          { type: 'TextBlock', text: titulo, weight: 'Bolder', size: 'Medium', color: cor, wrap: true },
          ...textos.map(t => ({ type: 'TextBlock', text: t, wrap: true, spacing: 'Small' })),
        ],
      },
    }],
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cartao), signal: ctrl.signal });
    if (r.status >= 300) {
      console.warn(`[monitor] Teams respondeu ${r.status}: ${(await r.text()).slice(0, 200)}`);
      return false;
    }
    return true;
  } catch (e: any) {
    console.warn('[monitor] Falha ao enviar ao Teams:', e?.message);
    return false;
  } finally {
    clearTimeout(timer);
  }
};

// Lista no alerta os campos de 'camposAlerta', ex.: { nuprocesso: "Processo", cdusuario: "Usuário" }
const listarCasosAlerta = (v: Verif, linhas: Record<string, any>[], total: number, maximo = 10) => {
  const campos = (v.camposAlerta || {}) as Record<string, string>;
  if (!Object.keys(campos).length || !linhas.length) return '';
  const itens = linhas.slice(0, maximo).map(l =>
    '◦ ' + Object.entries(campos).map(([col, rotulo]) => `${rotulo}: ${l[col] === null || l[col] === undefined ? '—' : String(l[col]).trim()}`).join(' · '));
  if (total > maximo) itens.push(`◦ … e mais ${total - maximo} (veja no painel)`);
  return itens.join('  \n');
};

// ------------------------------------------------------------------ acompanhamento de casos
const atualizarCasos = async (teamId: string, v: Verif, casosAtuais: NonNullable<ResultadoConsulta['casos']>, agora: Date) => {
  const rg = (v.registroGlpi || null) as any;
  if (!rg) return;
  const existentes = await prisma.monitorCaso.findMany({ where: { teamId, verificacao: v.nome } });
  const porChave = new Map(existentes.map(c => [c.chave, c]));
  const atuais = new Set<string>();
  const novos: any[] = [];
  const reabertos: { id: string; data: any }[] = [];
  const mudaram: { id: string; data: any }[] = [];
  const seguem: string[] = [];

  for (const caso of casosAtuais) {
    const chave = (caso.chave || '').trim();
    if (!chave.replace(/[\s|]/g, '') || atuais.has(chave)) continue;
    atuais.add(chave);
    const lotacao = caso.lotacao || '(sem lotação)';
    const processo = caso.processo || '';
    const c = porChave.get(chave);
    const base = { lotacao, processo, vistoUltimo: agora, ...(caso.dataCaso ? { dataCaso: caso.dataCaso.slice(0, 10) } : {}) };
    if (!c) {
      novos.push({ teamId, verificacao: v.nome, chave, vistoPrimeiro: agora, ...base });
    } else if (c.sumiuEm) {
      // tinha sumido e voltou a aparecer: é uma nova ocorrência
      reabertos.push({ id: c.id, data: { ...base, vistoPrimeiro: agora, resolvidoEm: null, sumiuEm: null, expirou: false, registrado: Prisma.DbNull, n2: Prisma.DbNull } });
    } else if (c.lotacao !== lotacao || c.processo !== processo || (caso.dataCaso && c.dataCaso !== caso.dataCaso.slice(0, 10))) {
      mudaram.push({ id: c.id, data: base });
    } else {
      seguem.push(c.id);
    }
  }

  // Os que sumiram da consulta: foram ajustados/reprocessados
  const hoje = diaIso(agora);
  const expiraram: string[] = [];
  const resolvidos: string[] = [];
  const soSumiram: string[] = [];
  for (const c of existentes) {
    if (atuais.has(c.chave) || c.sumiuEm) continue;
    const diaDoCaso = (c.dataCaso || diaIso(c.vistoPrimeiro)).slice(0, 10);
    if (rg.somente_do_dia && diaDoCaso < hoje) expiraram.push(c.id);
    else if (!c.resolvidoEm) resolvidos.push(c.id);
    else soSumiram.push(c.id);
  }

  const ops: any[] = [];
  if (novos.length) ops.push(prisma.monitorCaso.createMany({ data: novos, skipDuplicates: true }));
  if (seguem.length) ops.push(prisma.monitorCaso.updateMany({ where: { id: { in: seguem } }, data: { vistoUltimo: agora } }));
  for (const r of [...reabertos, ...mudaram]) ops.push(prisma.monitorCaso.update({ where: { id: r.id }, data: r.data }));
  if (expiraram.length) ops.push(prisma.monitorCaso.updateMany({ where: { id: { in: expiraram } }, data: { sumiuEm: agora, expirou: true } }));
  if (resolvidos.length) ops.push(prisma.monitorCaso.updateMany({ where: { id: { in: resolvidos } }, data: { sumiuEm: agora, resolvidoEm: agora } }));
  if (soSumiram.length) ops.push(prisma.monitorCaso.updateMany({ where: { id: { in: soSumiram } }, data: { sumiuEm: agora } }));
  // limpeza: casos registrados que já sumiram há mais de 60 dias
  ops.push(prisma.monitorCaso.deleteMany({
    where: { teamId, verificacao: v.nome, NOT: { registrado: { equals: Prisma.AnyNull } }, sumiuEm: { lt: new Date(agora.getTime() - 60 * 86400000) } },
  }));
  await prisma.$transaction(ops);
};

const salvarResultado = (teamId: string, r: ResultadoConsulta, status: string, origem: string, executadoPor: string, agora: Date) => {
  const data = {
    quantidade: r.erro ? null : r.quantidade,
    status, erro: r.erro || '', duracaoMs: Math.round(r.duracaoMs || 0), origem, executadoPor,
    executadoEm: r.executadoEm ? new Date(r.executadoEm) : agora,
    colunas: r.colunas || [], linhas: (r.linhas || []).slice(0, MAX_LINHAS),
  };
  return prisma.monitorResultado.upsert({
    where: { teamId_verificacao: { teamId, verificacao: r.nome } },
    create: { teamId, verificacao: r.nome, ...data },
    update: data,
  });
};

// ------------------------------------------------------------------ consulta avulsa (não alerta)
// Atualiza o acompanhamento dos casos só se ninguém mais estiver monitorando (uma aba grava por vez).
export const registrarConsultaAvulsa = async (teamId: string, resultados: ResultadoConsulta[], dono: string, executadoPor: string) => {
  const config = await garantirConfig(teamId);
  const verifs = await listarVerificacoes(teamId);
  const trava = await lerTrava(teamId, config.intervaloMin);
  // mesma pessoa (usuário do SIGPA antes do "@") pode atualizar os casos de outra aba, como na aba do registro
  const pessoa = (d: string) => d.split('@')[0];
  const podeAcompanhar = !trava || trava.dono === dono || (!!dono && pessoa(trava.dono) === pessoa(dono));
  const agora = new Date();
  const saida = [];
  for (const r of resultados) {
    const v = verifs.find(x => x.nome === r.nome);
    if (!v) continue;
    const status = r.erro ? 'ERRO_CONSULTA' : avaliar(v, r.quantidade ?? 0);
    await salvarResultado(teamId, r, status, 'consulta avulsa', executadoPor, agora);
    if (podeAcompanhar && !r.erro && v.registroGlpi && r.casos) await atualizarCasos(teamId, v, r.casos, agora);
    saida.push({ nome: r.nome, status, quantidade: r.quantidade });
  }
  return saida;
};

// ------------------------------------------------------------------ ciclo oficial (alerta + histórico)
export const registrarCiclo = async (teamId: string, resultados: ResultadoConsulta[], responsavel: string) => {
  const config = await garantirConfig(teamId);
  const verifs = await listarVerificacoes(teamId);
  const estado = { ...((config.estado || {}) as Record<string, any>) };
  const agora = new Date();
  const historico: any[] = [];
  const alertas: { v: Verif; qtd: number; desde: Date; novo: boolean; linhas: Record<string, any>[] }[] = [];
  const normalizados: { nome: string; desde: string | null }[] = [];
  const errosConsulta: string[] = [];
  estado._conexao = 'ok';

  for (const v of verifs) {
    if (!v.ativa) continue;
    const r = resultados.find(x => x.nome === v.nome);
    if (!r) continue;
    const status = r.erro ? 'ERRO_CONSULTA' : avaliar(v, r.quantidade ?? 0);
    await salvarResultado(teamId, r, status, 'monitor', responsavel, agora);
    if (!r.erro && v.registroGlpi && r.casos) {
      try { await atualizarCasos(teamId, v, r.casos, agora); } catch (e: any) { console.warn('[monitor] Acompanhamento de casos:', e?.message); }
    }
    historico.push({
      teamId, executadoEm: agora, responsavel, verificacao: v.nome, quantidade: r.erro ? null : r.quantidade,
      limite: v.limite, status, duracaoMs: Math.round(r.duracaoMs || 0), erro: r.erro || '',
    });

    const anterior = estado[v.nome] || {};
    if (status === 'ALERTA') {
      await prisma.monitorDetalhe.create({ data: { teamId, executadoEm: agora, verificacao: v.nome, linhas: (r.linhas || []).slice(0, MAX_DETALHES) } });
      const novo = anterior.status !== 'ALERTA';
      const desde = novo || !anterior.desde ? agora : new Date(anterior.desde);
      alertas.push({ v, qtd: r.quantidade ?? 0, desde, novo, linhas: r.linhas || [] });
      estado[v.nome] = { status: 'ALERTA', desde: desde.toISOString() };
    } else if (status === 'OK') {
      if (anterior.status === 'ALERTA') normalizados.push({ nome: v.nome, desde: anterior.desde || null });
      estado[v.nome] = { status: 'OK' };
    } else {
      errosConsulta.push(v.nome);
      estado[v.nome] = { ...anterior, status_consulta: 'erro' };
    }
  }

  if (historico.length) await prisma.monitorHistorico.createMany({ data: historico });
  await prisma.monitorConfig.update({ where: { teamId }, data: { estado } });

  // Uma única mensagem por ciclo com TUDO que está em alerta (novos primeiro)
  let teams = null as null | boolean;
  if (alertas.length || errosConsulta.length) {
    const nNovos = alertas.filter(a => a.novo).length;
    const titulo = `⚠️ Monitor SAJMP: ${alertas.length} em alerta` + (nNovos ? ` (${nNovos} novo${nNovos > 1 ? 's' : ''})` : '') + ` · ${fmtDiaHora(agora)}`;
    const linhas: string[] = [];
    for (const a of [...alertas].sort((x, y) => Number(y.novo) - Number(x.novo))) {
      const valor = a.v.tipoLimite === 'minimo' ? `só ${a.qtd} (mínimo ${a.v.limite})` : `${a.qtd} caso(s) (limite ${a.v.limite})`;
      const tempo = a.novo ? `desde ${fmtHora(a.desde)}` : `há ${duracao(a.desde, agora)} (desde ${fmtDiaHora(a.desde)})`;
      let linha = `${a.novo ? '🆕 ' : '• '}**${a.v.nome}**: ${valor} · ${tempo}`;
      if (a.novo && a.v.acao) linha += `  \nO que fazer: ${a.v.acao}`;
      const casos = listarCasosAlerta(a.v, a.linhas, a.qtd);
      if (casos) linha += '  \n' + casos;
      linhas.push(linha);
    }
    for (const nome of errosConsulta) linhas.push(`❗ **${nome}**: a consulta falhou neste ciclo (detalhe na tela do monitoramento).`);
    linhas.push(`Responsável pelo monitoramento: ${responsavel}`);
    teams = await enviarTeams(titulo, linhas);
  }

  // Também uma única mensagem por ciclo para tudo que normalizou
  if (normalizados.length) {
    const linhasOk = normalizados.map(n => `✅ **${n.nome}**` + (n.desde ? ` · ficou ${duracao(new Date(n.desde), agora)}min em alerta` : ''));
    const n = normalizados.length;
    await enviarTeams(`✅ Monitor SAJMP: ${n} normalizado${n > 1 ? 's' : ''} · ${fmtDiaHora(agora)}`, linhasOk, 'good');
  }

  return {
    emAlerta: alertas.map(a => a.v.nome),
    normalizados: normalizados.map(n => n.nome),
    errosConsulta,
    teams,
  };
};

// Sem conexão com o banco (VPN, senha, agente fechado): avisa no Teams uma vez só
export const registrarFalhaConexao = async (teamId: string, responsavel: string, motivo: string) => {
  const config = await garantirConfig(teamId);
  const estado = { ...((config.estado || {}) as Record<string, any>) };
  let avisou = false;
  if (estado._conexao !== 'falha') {
    avisou = await enviarTeams('Monitor SAJMP: sem conexão com o banco', [
      `Não foi possível rodar as consultas do monitoramento. ${motivo}`.trim(),
      `Responsável: ${responsavel}. Verifique a VPN, o agente e o usuário do SIGPA.`,
    ]);
  }
  estado._conexao = 'falha';
  await prisma.monitorConfig.update({ where: { teamId }, data: { estado } });
  return { avisou };
};

// ------------------------------------------------------------------ leitura para a tela
export const lerEstadoCompleto = async (teamId: string) => {
  const config = await garantirConfig(teamId);
  const [verifs, resultados, trava] = await Promise.all([
    listarVerificacoes(teamId),
    prisma.monitorResultado.findMany({
      where: { teamId },
      select: { verificacao: true, quantidade: true, status: true, erro: true, duracaoMs: true, origem: true, executadoEm: true, executadoPor: true },
    }),
    lerTrava(teamId, config.intervaloMin),
  ]);
  const estado = (config.estado || {}) as Record<string, any>;
  return {
    config: { intervaloMin: config.intervaloMin, horario: config.horario, fuso: FUSO },
    teams: teamsConfigurado(),
    conexao: estado._conexao || null,
    trava,
    verificacoes: verifs.map(v => ({
      id: v.id, nome: v.nome, descricao: v.descricao, acao: v.acao, sql: v.sql, limite: v.limite, tipoLimite: v.tipoLimite,
      ativa: v.ativa, condicao: descreverCondicao(v), registroGlpi: v.registroGlpi,
      estadoOficial: estado[v.nome] || {},
      resultado: resultados.find(r => r.verificacao === v.nome) || null,
    })),
  };
};

export const lerCasosDaVerificacao = (teamId: string, verificacao: string) =>
  prisma.monitorResultado.findUnique({
    where: { teamId_verificacao: { teamId, verificacao } },
    select: { colunas: true, linhas: true, quantidade: true, executadoEm: true },
  });

export const lerHistorico = async (teamId: string, dias: number) => {
  const desde = new Date(Date.now() - Math.min(Math.max(dias, 1), 90) * 86400000);
  const linhas = await prisma.monitorHistorico.findMany({
    where: { teamId, executadoEm: { gte: desde } },
    orderBy: { executadoEm: 'asc' },
    select: { executadoEm: true, verificacao: true, quantidade: true, status: true },
  });
  const por: Record<string, { t: string; q: number | null; s: string }[]> = {};
  for (const l of linhas) (por[l.verificacao] ||= []).push({ t: l.executadoEm.toISOString(), q: l.quantidade, s: l.status });
  return por;
};

// Ajustes feitos pela tela (limite, ação, ativa, SQL...)
export const atualizarVerificacao = (teamId: string, id: string, dados: any) => {
  const data: any = {};
  if (dados.limite !== undefined) data.limite = Math.max(0, Math.round(Number(dados.limite) || 0));
  if (dados.tipoLimite === 'minimo' || dados.tipoLimite === 'maximo') data.tipoLimite = dados.tipoLimite;
  if (typeof dados.ativa === 'boolean') data.ativa = dados.ativa;
  for (const k of ['descricao', 'acao', 'sql'] as const) if (typeof dados[k] === 'string') data[k] = dados[k];
  return prisma.monitorVerificacao.updateMany({ where: { id, teamId }, data });
};

export const atualizarConfig = async (teamId: string, dados: any) => {
  await garantirConfig(teamId);
  const data: any = {};
  if (dados.intervaloMin !== undefined) data.intervaloMin = Math.min(Math.max(Math.round(Number(dados.intervaloMin) || 30), 5), 240);
  if (dados.horario && /^\d{2}:\d{2}$/.test(dados.horario.inicio) && /^\d{2}:\d{2}$/.test(dados.horario.fim) && Array.isArray(dados.horario.dias_semana)) {
    data.horario = { inicio: dados.horario.inicio, fim: dados.horario.fim, dias_semana: dados.horario.dias_semana.map(Number).filter((n: number) => n >= 0 && n <= 6) };
  }
  return prisma.monitorConfig.update({ where: { teamId }, data });
};
