import api from './api';
import type { Ticket } from '../utils/types';

// Agente local (pasta glpi-agent/) que consulta o banco do GLPI pela VPN.
// Roda na máquina do usuário, por isso o endereço é localhost.
const AGENT_URL = import.meta.env.VITE_GLPI_AGENT_URL || 'http://localhost:3335';

// O .exe não contém senha, então pode ficar num link público (Release do GitHub)
export const AGENT_DOWNLOAD_URL: string =
  import.meta.env.VITE_GLPI_AGENT_DOWNLOAD_URL ||
  'https://github.com/mateusreis07/gestor-dashboard/releases/latest/download/agente-glpi.exe';

// O agente não está aberto neste computador (ou ainda não foi baixado)
export class AgentOfflineError extends Error {
  constructor() {
    super('Agente GLPI não encontrado neste computador.');
    this.name = 'AgentOfflineError';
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
  if (!response.ok) throw new Error(body.error || `Agente GLPI respondeu com erro ${response.status}`);
  return body as T;
};

type GlpiConfig = { db: { host: string; port: number; user: string; password: string }; grupo: string };

export const glpiAgent = {
  // true se o agente estiver aberto neste computador
  isRunning: async () => {
    try {
      await callAgent<{ ok: boolean }>('/status');
      return true;
    } catch {
      return false;
    }
  },

  fetchTickets: async (month: string) => {
    // Configuração do GLPI vem da API (só para usuários logados); o agente não guarda senha
    const { data: config } = await api.get<GlpiConfig>('/glpi/config');
    return callAgent<{ mes: string; grupo: string; total: number; tickets: Ticket[] }>('/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mes: month, ...config }),
    });
  },
};
