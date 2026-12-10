// Registro do monitoramento diário no GLPI (portado de registro_glpi.py do MonitorSAJMP).
//
// - N chamados de monitoramento por dia (padrão 7);
// - 1 chamado por LOTAÇÃO em cada verificação de ação, com os casos tratados:
//     * modo "manual": o analista marca o que tratou (os que sumiram da consulta já vêm marcados);
//     * modo "ao_sumir": só entra quando o caso some do monitoramento (= foi ajustado);
//     * modo "controle": não abre chamado próprio, só entra na descrição.
//
// Os chamados são criados pelo agente local (robô no formulário web do GLPI, com o login do
// analista). Aqui ficam a prévia, a descrição e o registro do que já foi criado, chamado a
// chamado, para nunca registrar em dobro, mesmo se algo falhar no meio.
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { garantirConfig, listarVerificacoes } from './monitorService';

const FUSO = 'America/Belem';
const TRAVA_REGISTRO_MIN = 15;

const diaIso = (d: Date | string | null | undefined) => {
  if (!d) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(d)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
};
const pad2 = (n: number) => String(n).padStart(2, '0');

export type CasoPrevia = {
  chave: string; processo: string; resolvido_em: string | null; registrado: any; n2?: any;
  visto_primeiro?: string; visto_ultimo?: string; selecionavel: boolean; marcado: boolean; controle?: boolean;
  massa?: { em: string; qtd: number };
};
export type GrupoPrevia = { verificacao: string; acao: string; modo: string; lotacao: string; casos: CasoPrevia[] };
export type Selecionado = { verificacao: string; chave: string };

const configGlpi = async (teamId: string) => {
  const cfg = await garantirConfig(teamId);
  const g = (cfg.glpi || {}) as any;
  if (!g.url) throw new Error('Parâmetros do GLPI não configurados no monitor.');
  return g;
};

const lerDia = (teamId: string, data: string) => prisma.monitorRegistroGlpi.findUnique({ where: { teamId_data: { teamId, data } } });

// Maior quantidade encontrada em cada verificação nos ciclos oficiais do dia
const resumoDoDia = async (teamId: string, data: string) => {
  const inicio = new Date(`${data}T00:00:00-03:00`);
  const fim = new Date(inicio.getTime() + 86400000);
  const linhas = await prisma.monitorHistorico.findMany({
    where: { teamId, executadoEm: { gte: inicio, lt: fim } },
    orderBy: { executadoEm: 'asc' },
    select: { verificacao: true, quantidade: true, status: true },
  });
  const maior = new Map<string, { quantidade: number; status: string }>();
  for (const l of linhas) {
    if (l.quantidade === null) continue;
    const atual = maior.get(l.verificacao);
    if (!atual || l.quantidade > atual.quantidade) maior.set(l.verificacao, { quantidade: l.quantidade, status: l.status });
  }
  return maior;
};

export const montarPrevia = async (teamId: string, data: string) => {
  const g = await configGlpi(teamId);
  const dia = await lerDia(teamId, data);
  const jaMon = ((dia?.monitoramento || []) as number[]);
  const totalMon = Number(g.chamados_monitoramento ?? 7);
  const verifs = await listarVerificacoes(teamId);
  const todosCasos = await prisma.monitorCaso.findMany({ where: { teamId } });
  const limiar = Number(g.limiar_saida_em_massa ?? 10);
  const grupos: GrupoPrevia[] = [];

  for (const v of verifs) {
    const rg = (v.registroGlpi || null) as any;
    if (!rg || !v.ativa) continue;
    const modo = rg.modo || 'manual';
    const porLot = new Map<string, CasoPrevia[]>();
    const add = (lot: string, item: CasoPrevia) => {
      const k = lot || '(sem lotação)';
      if (!porLot.has(k)) porLot.set(k, []);
      porLot.get(k)!.push(item);
    };
    const casos = todosCasos.filter(c => c.verificacao === v.nome)
      .sort((a, b) => a.lotacao.localeCompare(b.lotacao) || a.processo.localeCompare(b.processo));

    for (const c of casos) {
      const reg = c.registrado as any;
      const n2 = c.n2 as any;
      const resolvidoIso = c.resolvidoEm ? c.resolvidoEm.toISOString() : null;
      if (c.expirou && !reg) continue; // saiu da consulta só pela data (janela "somente do dia")
      if (n2 && !reg) {
        // ajustado pelo N2 / problema de integração: não vira chamado; aparece no dia em que foi marcado
        if (diaIso(n2.em) !== data) continue;
        add(c.lotacao, { chave: c.chave, processo: c.processo, resolvido_em: resolvidoIso, registrado: null, n2, selecionavel: false, marcado: false });
        continue;
      }
      // Ajustados aparecem SÓ no dia em que foram ajustados; os não ajustados continuam aparecendo até sair da consulta
      const diaAjuste = diaIso(c.resolvidoEm);
      if (!reg && diaAjuste && diaAjuste < data) continue;
      if (!reg && !diaAjuste && diaIso(c.vistoPrimeiro) > data) continue; // ainda não existia no dia escolhido
      if (modo === 'controle') {
        if (diaAjuste && diaAjuste !== data) continue;
        if (diaIso(c.vistoPrimeiro) > data) continue;
        add(c.lotacao, { chave: c.chave, processo: c.processo, resolvido_em: resolvidoIso, registrado: null, selecionavel: false, marcado: false, controle: true });
        continue;
      }
      if (reg) {
        // já registrado: aparece só no dia em que foi registrado, travado
        if (diaIso(reg.em) !== data) continue;
        add(c.lotacao, { chave: c.chave, processo: c.processo, resolvido_em: resolvidoIso, registrado: reg, selecionavel: false, marcado: true });
        continue;
      }
      const resolvido = diaAjuste && diaAjuste > data ? null : resolvidoIso; // resolvido depois da data: para ela, ainda estava pendente
      add(c.lotacao, {
        chave: c.chave, processo: c.processo, resolvido_em: resolvido, registrado: null,
        visto_primeiro: c.vistoPrimeiro.toISOString(), visto_ultimo: c.vistoUltimo.toISOString(),
        selecionavel: !!resolvido || modo === 'manual', marcado: !!resolvido,
      });
    }

    // Saída em massa: muitos casos que somem no MESMO ciclo costumam ser reprocessamento geral
    // (problema de integração corrigido pelo N2), não ajuste individual. Vêm desmarcados e sinalizados.
    const porMomento = new Map<string, CasoPrevia[]>();
    for (const itens of porLot.values()) {
      for (const it of itens) {
        if (it.resolvido_em && !it.registrado && !it.n2 && !it.controle) {
          if (!porMomento.has(it.resolvido_em)) porMomento.set(it.resolvido_em, []);
          porMomento.get(it.resolvido_em)!.push(it);
        }
      }
    }
    for (const [momento, its] of porMomento) {
      if (its.length >= limiar) for (const it of its) { it.massa = { em: momento, qtd: its.length }; it.marcado = false; }
    }
    for (const [lotacao, itens] of porLot) grupos.push({ verificacao: v.nome, acao: rg.acao || v.nome, modo, lotacao, casos: itens });
  }

  const resumo = await resumoDoDia(teamId, data);
  return {
    data,
    url_glpi: String(g.url).replace(/\/+$/, ''),
    monitoramento: { total: totalMon, ja_registrados: jaMon, faltam: Math.max(0, totalMon - jaMon.length) },
    acoes_registradas: ((dia?.acoes || []) as any[]),
    em_andamento: emAndamentoValido(dia?.emAndamento),
    grupos,
    resumo: [...resumo.entries()].map(([verificacao, r]) => ({ verificacao, quantidade: r.quantidade, status: r.status })),
  };
};

const selecaoEmGrupos = (grupos: GrupoPrevia[], selecionados: Selecionado[]) => {
  const escolhidos = new Set(selecionados.map(s => `${s.verificacao}\u0000${s.chave}`));
  return grupos
    .map(gr => ({ ...gr, casos: gr.casos.filter(c => c.selecionavel && escolhidos.has(`${gr.verificacao}\u0000${c.chave}`)) }))
    .filter(gr => gr.casos.length);
};

export const planejar = async (teamId: string, data: string, selecionados: Selecionado[], incluirMonitoramento = true) => {
  const previa = await montarPrevia(teamId, data);
  const grupos = selecaoEmGrupos(previa.grupos, selecionados);
  const nMon = incluirMonitoramento ? previa.monitoramento.faltam : 0;
  return { previa, grupos, nMon };
};

export const gerarDescricao = async (teamId: string, data: string, selecionados: Selecionado[], responsavel: string, incluirMonitoramento = true) => {
  const g = await configGlpi(teamId);
  const { previa, grupos, nMon } = await planejar(teamId, data, selecionados, incluirMonitoramento);
  const [ano, mes, diaN] = data.split('-');
  const linhas: string[] = [`Monitoramento Diário SAJMP – ${diaN}/${mes}/${ano}`, `Responsável: ${responsavel}`, ''];
  const resumo = new Map(previa.resumo.map(r => [r.verificacao, r.quantidade]));
  if (incluirMonitoramento) {
    linhas.push('Verificações realizadas (maior quantidade encontrada no dia):');
    for (const v of await listarVerificacoes(teamId)) {
      if (!v.ativa) continue;
      const q = resumo.get(v.nome);
      linhas.push(`- ${v.nome}` + (q !== undefined && q !== null ? `: ${q}` : ''));
    }
    linhas.push('');
  }
  const porAcao = new Map<string, GrupoPrevia[]>();
  for (const gr of grupos) { if (!porAcao.has(gr.acao)) porAcao.set(gr.acao, []); porAcao.get(gr.acao)!.push(gr); }
  // verificações "só controle" (já contadas nos chamados de monitoramento): só quantidades
  const controle = new Map<string, GrupoPrevia[]>();
  for (const gr of previa.grupos) if (gr.modo === 'controle') { if (!controle.has(gr.acao)) controle.set(gr.acao, []); controle.get(gr.acao)!.push(gr); }
  if (porAcao.size || controle.size) linhas.push('Ações realizadas:');
  for (const [acao, grs] of porAcao) {
    linhas.push(`${acao}: ${pad2(grs.length)}`); // nº de chamados (1 por lotação)
    for (const gr of grs) linhas.push(`- ${gr.lotacao} (${gr.casos.length}): ${gr.casos.map(c => c.processo || c.chave).join(', ')}`);
    linhas.push('');
  }
  for (const [acao, grs] of controle) {
    const casos = grs.flatMap(x => x.casos).filter(c => !c.n2);
    if (!casos.length) continue;
    const aj = casos.filter(c => c.resolvido_em).length;
    linhas.push(`${acao}: ${pad2(aj)} ajustado${aj !== 1 ? 's' : ''} · ${pad2(casos.length - aj)} no monitoramento (somente controle – já incluído nos chamados de monitoramento)`);
    for (const x of grs) {
      const cs = x.casos.filter(c => !c.n2);
      if (cs.length) linhas.push(`- ${x.lotacao} (${cs.length}): ${cs.map(c => (c.processo || c.chave) + (c.resolvido_em ? ' (ajustado)' : '')).join(', ')}`);
    }
    linhas.push('');
  }
  // ajustados pelo N2 / problema de integração: só informativo
  const n2 = new Map<string, CasoPrevia[]>();
  for (const gr of previa.grupos) for (const c of gr.casos) if (c.n2) { if (!n2.has(gr.verificacao)) n2.set(gr.verificacao, []); n2.get(gr.verificacao)!.push(c); }
  if (n2.size) {
    linhas.push('Ajustados pelo N2 / problema de integração (não registrados individualmente):');
    for (const [verif, cs] of n2) {
      const chamados = [...new Set(cs.map(c => c.n2?.chamado).filter(Boolean))].sort();
      linhas.push(`- ${verif}: ${pad2(cs.length)}` + (chamados.length ? ` (chamado interno ${chamados.join(', ')})` : ''));
    }
    linhas.push('');
  }
  const nMonDesc = incluirMonitoramento ? Number(g.chamados_monitoramento ?? 7) : 0;
  const partes = [...(nMonDesc ? [`${nMonDesc} de monitoramento`] : []), ...[...porAcao].map(([acao, grs]) => `${grs.length} de ${acao.slice(0, 1).toLowerCase() + acao.slice(1)}`)];
  const total = nMonDesc + [...porAcao.values()].reduce((a, grs) => a + grs.length, 0);
  if (partes.length) linhas.push(`Chamados abertos: ${total} (${partes.join(' + ')}).`);
  return { texto: linhas.join('\n').trimEnd(), n_monitoramento: nMon, n_acoes: grupos.length, total: nMon + grupos.length };
};

// Marca (ou desmarca) casos como ajustados pelo N2 / problema de integração. Já registrados não mudam.
export const marcarN2 = async (teamId: string, itens: Selecionado[], por: string, chamado = '', desfazer = false) => {
  let alterados = 0;
  const agora = new Date().toISOString();
  for (const it of itens) {
    const c = await prisma.monitorCaso.findUnique({ where: { teamId_verificacao_chave: { teamId, verificacao: it.verificacao, chave: it.chave } } });
    if (!c || c.registrado) continue;
    if (desfazer) {
      if (!c.n2) continue;
      await prisma.monitorCaso.update({ where: { id: c.id }, data: { n2: Prisma.DbNull } });
    } else {
      await prisma.monitorCaso.update({ where: { id: c.id }, data: { n2: { em: agora, por, chamado: (chamado || '').trim() } } });
    }
    alterados++;
  }
  return alterados;
};

// ------------------------------------------------------------------ registro (um por vez)
const emAndamentoValido = (v: any) => {
  if (!v?.desde) return null;
  return Date.now() - new Date(v.desde).getTime() < TRAVA_REGISTRO_MIN * 60000 ? v : null;
};

// Reserva o registro do dia e devolve a fila de chamados a criar (o agente cria um por vez)
export const iniciarRegistro = async (teamId: string, data: string, selecionados: Selecionado[], incluirMonitoramento: boolean, soUm: boolean, por: string) => {
  const g = await configGlpi(teamId);
  const dia = await prisma.monitorRegistroGlpi.upsert({
    where: { teamId_data: { teamId, data } },
    create: { teamId, data, por },
    update: {},
  });
  const andamento = emAndamentoValido(dia.emAndamento);
  if (andamento && andamento.por !== por) {
    return { ok: false as const, erro: `${andamento.por} já está registrando os chamados deste dia (desde ${new Date(andamento.desde).toLocaleTimeString('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' })}). Aguarde terminar.` };
  }
  const { grupos, nMon } = await planejar(teamId, data, selecionados, incluirMonitoramento);
  let fila: { tipo: 'monitoramento' | 'acao'; grupo?: { verificacao: string; lotacao: string; casos: { chave: string; processo: string }[] } }[] = [
    ...Array.from({ length: nMon }, () => ({ tipo: 'monitoramento' as const })),
    ...grupos.map(gr => ({ tipo: 'acao' as const, grupo: { verificacao: gr.verificacao, lotacao: gr.lotacao, casos: gr.casos.map(c => ({ chave: c.chave, processo: c.processo })) } })),
  ];
  if (soUm) fila = fila.slice(0, 1);
  if (!fila.length) return { ok: false as const, erro: 'Nada a registrar.' };
  await prisma.monitorRegistroGlpi.update({ where: { id: dia.id }, data: { emAndamento: { por, desde: new Date().toISOString() } } });
  return {
    ok: true as const,
    fila,
    glpi: {
      url: String(g.url).replace(/\/+$/, ''),
      perfil: g.perfil || 'Técnico',
      titulo: g.titulo || 'Monitoramento Diário',
      campos: { type: g.campos?.type, status: g.campos?.status, itilcategories_id: g.campos?.itilcategories_id, requesttypes_id: g.campos?.requesttypes_id, locations_id: g.campos?.locations_id },
      grupoAtribuido: g.campos?.grupo_atribuido,
      verificarSsl: g.verificar_ssl !== false,
    },
  };
};

// Anota cada chamado assim que é criado (se algo falhar no meio, nada é registrado de novo)
export const anotarChamado = async (teamId: string, data: string, tipo: 'monitoramento' | 'acao', chamado: number, por: string,
  grupo?: { verificacao: string; lotacao: string; casos: { chave: string; processo: string }[] }) => {
  const agora = new Date();
  await prisma.$transaction(async (tx) => {
    const dia = await tx.monitorRegistroGlpi.upsert({ where: { teamId_data: { teamId, data } }, create: { teamId, data, por }, update: {} });
    const monitoramento = [...((dia.monitoramento || []) as number[])];
    const acoes = [...((dia.acoes || []) as any[])];
    if (tipo === 'monitoramento') {
      monitoramento.push(chamado);
    } else if (grupo) {
      acoes.push({ chamado, verificacao: grupo.verificacao, lotacao: grupo.lotacao, processos: grupo.casos.map(c => c.processo || c.chave), por, em: agora.toISOString() });
      for (const c of grupo.casos) {
        const caso = await tx.monitorCaso.findUnique({ where: { teamId_verificacao_chave: { teamId, verificacao: grupo.verificacao, chave: c.chave } } });
        if (!caso) continue;
        await tx.monitorCaso.update({
          where: { id: caso.id },
          data: { registrado: { chamado, em: agora.toISOString(), por }, ...(caso.resolvidoEm ? {} : { resolvidoEm: agora }) },
        });
      }
    }
    await tx.monitorRegistroGlpi.update({
      where: { id: dia.id },
      data: { monitoramento, acoes, por: dia.por || por, emAndamento: { por, desde: agora.toISOString() } },
    });
  });
};

export const finalizarRegistro = async (teamId: string, data: string) => {
  await prisma.monitorRegistroGlpi.updateMany({ where: { teamId, data }, data: { emAndamento: Prisma.DbNull } });
};
