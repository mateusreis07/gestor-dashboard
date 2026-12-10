import api from './api';
import type { Ticket } from '../utils/types';
import type { DadosIndicadores, PainelSigpa, SnapshotEvolucao } from './indicadoresService';
import type { ResultadoAgente } from './monitorService';

// Agente local (pasta glpi-agent/) que consulta os bancos do GLPI e do SIGPA pela VPN.
// Roda na máquina do usuário, por isso o endereço é localhost.
const AGENT_URL = import.meta.env.VITE_GLPI_AGENT_URL || 'http://localhost:3335';

// O .exe não contém senha, então pode ficar num link público (Release do GitHub)
export const AGENT_DOWNLOAD_URL: string =
  import.meta.env.VITE_GLPI_AGENT_DOWNLOAD_URL ||
  'https://github.com/mateusreis07/gestor-dashboard/releases/latest/download/agente-glpi.exe';

// Versão do agente que trouxe as consultas do SIGPA e dos chamados por mês
export const AGENT_VERSION_SIGPA = '2.1.0';
// Versão do agente que monta o painel de indicadores (igual ao painel público)
export const AGENT_VERSION_PAINEL = '2.2.0';
// Versão do agente que roda as verificações do Monitor SAJMP
export const AGENT_VERSION_MONITOR = '2.3.0';
// Versão do agente com o robô de registro no GLPI
export const AGENT_VERSION_GLPI = '2.4.1';

// O agente não está aberto neste computador (ou ainda não foi baixado)
export class AgentOfflineError extends Error {
  constructor() {
    super('Agente GLPI não encontrado neste computador.');
    this.name = 'AgentOfflineError';
  }
}

// Usuário ou senha do SIGPA ausentes ou recusados pelo banco
export class SigpaAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SigpaAuthError';
  }
}

const callAgent = async <T>(path: string, init?: RequestInit): Promise<T> => {
  let response: Response;
  try {
    response = await fetch(`${AGENT_URL}${path}`, { cache: 'no-store', ...init });
  } catch {
    throw new AgentOfflineError();
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    // O agente só responde 401 para o acesso ao SIGPA (falta de usuário ou senha recusada)
    if (response.status === 401) throw new SigpaAuthError(body.error || 'Usuário ou senha do SIGPA inválidos.');
    throw new Error(body.error || `Agente GLPI respondeu com erro ${response.status}`);
  }
  return body as T;
};

const postAgent = <T>(path: string, body: unknown) => callAgent<T>(path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

// "2.10.0" >= "2.9.1"
export const versionAtLeast = (version: string, min: string) => {
  const a = version.split('.').map(Number);
  const b = min.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return true;
};

type GlpiConfig = { db: { host: string; port: number; user: string; password: string }; grupo: string };
// Configuração do GLPI vem da API (só para usuários logados); o agente não guarda senha
const getGlpiConfig = async () => (await api.get<GlpiConfig>('/glpi/config')).data;

export type SigpaCredentials = { user: string; password: string };
export type SigpaMonth = { mes: string; documentos: number; extrajudiciais: number; movimentos: number; peticionamento: number };

export const glpiAgent = {
  // Versão do agente aberto neste computador, ou null se não estiver aberto
  getVersion: async (): Promise<string | null> => {
    try {
      const status = await callAgent<{ ok: boolean; versao?: string }>('/status');
      return status.versao || '0.0.0';
    } catch {
      return null;
    }
  },

  // true se o agente estiver aberto (e, se informado, na versão mínima)
  isRunning: async (minVersion?: string) => {
    const version = await glpiAgent.getVersion();
    return !!version && (!minVersion || versionAtLeast(version, minVersion));
  },

  fetchTickets: async (month: string) => {
    const config = await getGlpiConfig();
    return postAgent<{ mes: string; grupo: string; total: number; tickets: Ticket[] }>('/tickets', { mes: month, ...config });
  },

  // Total de chamados do grupo em cada mês do ano (Dados Institucionais)
  fetchCallsPerMonth: async (year: string) => {
    const config = await getGlpiConfig();
    return postAgent<{ ano: string; meses: { mes: string; total: number }[] }>('/glpi/chamados-por-mes', { ano: year, ...config });
  },

  // Indicadores do SIGPA em cada mês do ano, com o usuário do SIGPA de quem está usando
  fetchSigpaIndicators: (year: string, sigpa: SigpaCredentials) =>
    postAgent<{ ano: string; meses: SigpaMonth[] }>('/sigpa/indicadores', { ano: year, sigpa }),

  // Painel de indicadores do mês (GLPI + SIGPA), no formato publicado no painel público
  fetchMonthlyPanel: async (month: string, sigpa: SigpaCredentials, team: { analistas: string[]; excluirRequerentes: string[] }) => {
    const config = await getGlpiConfig();
    return postAgent<{ periodo: { ano: number; mes: number }; dados: DadosIndicadores }>('/indicadores', { mes: month, ...config, sigpa, ...team });
  },

  // Monitor SAJMP: roda as verificações no SIGPA (sessão somente leitura, no agente)
  runMonitorChecks: (verificacoes: { nome: string; sql: string; campoLotacao?: string }[], sigpa: SigpaCredentials) =>
    postAgent<{ resultados: ResultadoAgente[] }>('/monitor/consultar', { verificacoes, sigpa, timeoutS: 120 }),

  // Registro no GLPI pelo formulário web (robô no agente); a senha só é usada para entrar
  glpiOpenSession: (p: { url: string; usuario: string; senha: string; perfil: string; verificarSsl: boolean }) =>
    postAgent<{ sessao: string }>('/glpi/sessao', p),
  glpiCreateTicket: (p: { sessao: string; titulo: string; descricao: string; campos: Record<string, number>; grupoAtribuido: number }) =>
    postAgent<{ chamado: number }>('/glpi/chamado', p),
  glpiCloseSession: (sessao: string) => postAgent<{ ok: boolean }>('/glpi/encerrar', { sessao }).catch(() => ({ ok: false })),

  // Evolução total de um painel do SIGPA (desde a implantação até o último mês completo)
  fetchSigpaEvolution: (painel: PainelSigpa, sigpa: SigpaCredentials) =>
    postAgent<Omit<SnapshotEvolucao, 'publicadoEm'>>('/sigpa/evolucao', { painel, sigpa }),
};

// Credenciais do SIGPA ficam só neste navegador (cada pessoa usa o próprio usuário)
const SIGPA_KEY = 'gestor_sigpa_credentials';
export const sigpaCredentials = {
  get: (): SigpaCredentials | null => {
    try {
      const c = JSON.parse(localStorage.getItem(SIGPA_KEY) || 'null');
      return c?.user && c?.password ? c : null;
    } catch {
      return null;
    }
  },
  save: (c: SigpaCredentials) => {
    try { localStorage.setItem(SIGPA_KEY, JSON.stringify(c)); } catch { /* navegador sem storage */ }
  },
  clear: () => {
    try { localStorage.removeItem(SIGPA_KEY); } catch { /* navegador sem storage */ }
  },
};
