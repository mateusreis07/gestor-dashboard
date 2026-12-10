import api from './api';

// Monitor SAJMP: API do gestor (estado, histórico, casos, trava) + funções auxiliares.

export type Horario = { inicio: string; fim: string; dias_semana: number[] }; // 0 = segunda
export type Trava = { dono: string; nome: string; desde: string; sinal: string } | null;

export type ResultadoResumo = {
  verificacao: string; quantidade: number | null; status: 'OK' | 'ALERTA' | 'ERRO_CONSULTA'; erro: string;
  duracaoMs: number; origem: string; executadoEm: string; executadoPor: string;
};

export type Verificacao = {
  id: string; nome: string; descricao: string; acao: string; sql: string; limite: number; tipoLimite: 'maximo' | 'minimo';
  ativa: boolean; condicao: string; registroGlpi: RegistroGlpi | null;
  estadoOficial: { status?: string; desde?: string; status_consulta?: string };
  resultado: ResultadoResumo | null;
};

export type RegistroGlpi = { acao?: string; modo?: string; campos_chave?: string[]; campos_processo?: string[]; campo_lotacao?: string; campo_data?: string; somente_do_dia?: boolean };

export type EstadoMonitor = {
  config: { intervaloMin: number; horario: Horario; fuso: string };
  teams: boolean;
  conexao: 'ok' | 'falha' | null;
  trava: Trava;
  verificacoes: Verificacao[];
  podeEditar: boolean;
};

export type ResultadoAgente = {
  nome: string; colunas: string[]; linhas: Record<string, any>[]; quantidade: number | null; erro: string; duracaoMs: number; executadoEm: string;
};

export const MAX_LINHAS_ENVIO = 500;

const txt = (x: any) => (x === null || x === undefined ? '' : String(x).trim());

// Casos (processo + lotação) de TODAS as linhas, para o acompanhamento do registro no GLPI
export const extrairCasos = (rg: RegistroGlpi | null, linhas: Record<string, any>[]) => {
  if (!rg) return undefined;
  const campoLot = rg.campo_lotacao || 'delocal';
  return linhas.map(l => ({
    chave: (rg.campos_chave || []).map(c => txt(l[c])).join(' | '),
    lotacao: txt(l[campoLot]) || '(sem lotação)',
    processo: (rg.campos_processo || []).map(c => txt(l[c])).filter(Boolean).join(' / '),
    dataCaso: rg.campo_data && l[rg.campo_data] !== null && l[rg.campo_data] !== undefined ? txt(l[rg.campo_data]).slice(0, 10) : null,
  }));
};

// Prepara o envio ao gestor: linhas cortadas para exibição, casos completos para o acompanhamento
export const paraEnvio = (r: ResultadoAgente, v?: Verificacao) => ({
  ...r,
  linhas: r.linhas.slice(0, MAX_LINHAS_ENVIO),
  casos: v && !r.erro ? extrairCasos(v.registroGlpi, r.linhas) : undefined,
});

// Dentro do horário de monitoramento, no fuso de Belém (dias: 0 = segunda ... 6 = domingo)
export const dentroDoHorario = (h: Horario, fuso = 'America/Belem', agora = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: fuso, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(agora).map(x => [x.type, x.value]));
  const dia = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday);
  const hora = `${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
  return (h.dias_semana || [0, 1, 2, 3, 4]).includes(dia) && hora >= (h.inicio || '07:30') && hora <= (h.fim || '18:30');
};

const base = (teamId: string) => `/monitor/${teamId}`;

export const monitorApi = {
  estado: async (teamId: string) => (await api.get<EstadoMonitor>(`${base(teamId)}/estado`)).data,
  historico: async (teamId: string, dias = 7) =>
    (await api.get<Record<string, { t: string; q: number | null; s: string }[]>>(`${base(teamId)}/historico`, { params: { dias } })).data,
  casos: async (teamId: string, verificacao: string) =>
    (await api.get<{ colunas: string[]; linhas: Record<string, any>[]; quantidade: number | null; executadoEm: string | null }>(`${base(teamId)}/casos`, { params: { verificacao } })).data,
  enviarResultados: async (teamId: string, body: { origem: 'monitor' | 'consulta avulsa'; dono: string; responsavel: string; resultados: any[] }) =>
    (await api.post(`${base(teamId)}/resultados`, body)).data,
  falhaConexao: async (teamId: string, responsavel: string, motivo: string) =>
    (await api.post(`${base(teamId)}/falha-conexao`, { responsavel, motivo })).data,
  trava: async (teamId: string, acao: 'iniciar' | 'sinal' | 'liberar', body: { dono: string; nome?: string; assumir?: boolean }) =>
    (await api.post(`${base(teamId)}/trava/${acao}`, body)).data,
  testarTeams: async (teamId: string, responsavel: string) => (await api.post(`${base(teamId)}/testar-teams`, { responsavel })).data,
  atualizarVerificacao: async (teamId: string, id: string, dados: Partial<Pick<Verificacao, 'limite' | 'tipoLimite' | 'ativa' | 'acao' | 'descricao' | 'sql'>>) =>
    (await api.put(`${base(teamId)}/verificacoes/${id}`, dados)).data,
  atualizarConfig: async (teamId: string, dados: { intervaloMin?: number; horario?: Horario }) =>
    (await api.put(`${base(teamId)}/config`, dados)).data,
};
