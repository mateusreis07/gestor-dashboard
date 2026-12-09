import type { Ticket } from '../utils/types';

// Agente local (pasta glpi-agent/) que consulta o banco do GLPI pela VPN.
// Roda na máquina do usuário, por isso o endereço é localhost.
const AGENT_URL = import.meta.env.VITE_GLPI_AGENT_URL || 'http://localhost:3335';

// Link interno (ex.: OneDrive/SharePoint da empresa) para baixar o agente-glpi.exe; opcional
export const AGENT_DOWNLOAD_URL: string | undefined = import.meta.env.VITE_GLPI_AGENT_DOWNLOAD_URL || undefined;

export const AGENT_OFFLINE_MSG =
  'Agente GLPI não encontrado. Abra o "agente-glpi.exe" neste computador e confirme que está conectado na VPN.';

const request = async <T>(path: string): Promise<T> => {
  let response: Response;
  try {
    response = await fetch(`${AGENT_URL}${path}`, { cache: 'no-store' });
  } catch {
    throw new Error(AGENT_OFFLINE_MSG);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Agente GLPI respondeu com erro ${response.status}`);
  return body as T;
};

export const glpiAgent = {
  status: () => request<{ ok: boolean; grupo: string }>('/status'),

  fetchTickets: (month: string) =>
    request<{ mes: string; grupo: string; total: number; tickets: Ticket[] }>(`/tickets?mes=${encodeURIComponent(month)}`),
};
