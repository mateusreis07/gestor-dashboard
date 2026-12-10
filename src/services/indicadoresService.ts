import api from './api';

// Mesmo armazenamento lido pelo painel público (indicadores-mppa.vercel.app)
export const BLOB_BASE_URL: string =
  import.meta.env.VITE_BLOB_BASE_URL || 'https://j38yizihjj4fbhb0.public.blob.vercel-storage.com';

export const PAINEIS_SIGPA = ['documentosEmitidos', 'novosExtrajudiciais', 'movimentosTaxonomicos', 'evolucaoPeticionamento'] as const;
export type PainelSigpa = typeof PAINEIS_SIGPA[number];

// Analistas titulares do time (gráfico "Média de Chamados por Analista").
// A comparação com o GLPI ignora maiúsculas e acentos.
export const ANALISTAS_TITULARES = [
  'Mateus Pereira Reis',
  'Bruna Caroline Castor da Silva',
  'Thiago Silva da Rocha',
  'Jan Roberto de Souza Ramos',
  'Fabricio Andre Bonifacio Cunha',
];

// Pessoas do time que não entram no "Top 10 Requerentes" (como no painel original)
export const EXCLUIR_REQUERENTES = [
  'MATEUS PEREIRA REIS',
  'BRUNA CAROLINE CASTOR DA SILVA',
  'FABRICIO ANDRE BONIFÁCIO CUNHA',
  'Thiago Silva da Rocha',
  'Jan Roberto de Souza Ramos',
];

export type SigpaLinha = { mes: string; ano: string; mes_ano: string; quantidade: number };

export type DadosIndicadores = {
  resumo: { name: string; value: number }[];
  historico: { name: string; total: number }[];
  topRequerentes: { requerente: string; total: number }[];
  topCategorias: { categoria: string; total: number }[];
  efetividadeData: { status: string; total: number }[];
  chamadosPorAnalista: { analista: string; total: number; suplente: boolean }[];
  sigpa?: Record<PainelSigpa, SigpaLinha[]>;
};

export type SnapshotMes = {
  periodo: { ano: number; mes: number };
  publicadoEm: string;
  dados: DadosIndicadores;
};

export type MesPublicado = { ano: number; mes: number; chave: string; atualizadoEm: string };

export type SnapshotEvolucao = {
  painel: PainelSigpa;
  implantacao: string;
  ate: { ano: number; mes: number };
  publicadoEm: string;
  dados: SigpaLinha[];
};

const lerBlob = async <T>(path: string): Promise<T> => {
  const res = await fetch(`${BLOB_BASE_URL}/${path}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Arquivo ${path} não encontrado`);
  return res.json();
};

export const indicadoresService = {
  // Meses já publicados (mais recente primeiro)
  listarMeses: async (): Promise<MesPublicado[]> => {
    try {
      const indice = await lerBlob<{ meses: MesPublicado[] }>('snapshot/indice.json');
      return indice.meses || [];
    } catch {
      return [];
    }
  },

  carregarMes: (chave: string) => lerBlob<SnapshotMes>(`snapshot/meses/${chave}.json`),

  // Evolução total publicada de cada painel do SIGPA (os que não existirem ficam de fora)
  carregarEvolucao: async (): Promise<Partial<Record<PainelSigpa, SnapshotEvolucao>>> => {
    const resultados = await Promise.allSettled(PAINEIS_SIGPA.map(async p => [p, await lerBlob<SnapshotEvolucao>(`snapshot/evolucao-sigpa/${p}.json`)] as const));
    return Object.fromEntries(resultados.flatMap(r => (r.status === 'fulfilled' ? [r.value] : [])));
  },

  publicarMes: async (periodo: { ano: number; mes: number }, dados: DadosIndicadores) =>
    (await api.post<{ chave: string; publicadoEm: string }>('/indicadores/publicar', { periodo, dados })).data,

  publicarEvolucao: async (evolucao: Omit<SnapshotEvolucao, 'publicadoEm'>) =>
    (await api.post<{ publicadoEm: string }>(`/indicadores/publicar/evolucao-sigpa/${evolucao.painel}`, evolucao)).data,
};
