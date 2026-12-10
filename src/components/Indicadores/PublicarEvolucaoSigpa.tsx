import { TrendingUp, RefreshCw, CheckCircle, AlertTriangle, Loader2 } from 'lucide-react';
import type { PainelSigpa } from '../../services/indicadoresService';

// Cartão "Evolução Total SIGPA (painel público)", igual ao do projeto indicadores:
// atualiza e publica um painel por vez para não sobrecarregar a base do SIGPA.

export const PAINEIS_EVOLUCAO: { key: PainelSigpa; titulo: string }[] = [
  { key: 'documentosEmitidos', titulo: 'Documentos Emitidos' },
  { key: 'novosExtrajudiciais', titulo: 'Novos Extrajudiciais' },
  { key: 'movimentosTaxonomicos', titulo: 'Movimentos Taxonômicos' },
  { key: 'evolucaoPeticionamento', titulo: 'Evolução de Peticionamento' },
];

export type EstadoPainel = { estado?: 'fila' | 'executando' | 'ok' | 'erro'; duracao?: number; erro?: string };

interface Props {
  publicadoEm: Partial<Record<PainelSigpa, string>>;
  status: Partial<Record<PainelSigpa, EstadoPainel>>;
  executando: boolean;
  onAtualizar: (paineis: PainelSigpa[]) => void;
}

const renderEstado = (s: EstadoPainel = {}) => {
  switch (s.estado) {
    case 'fila':
      return <span style={{ color: 'var(--text-secondary)' }}>Na fila...</span>;
    case 'executando':
      return <span style={{ color: '#6366f1', display: 'flex', alignItems: 'center', gap: '6px' }}><Loader2 size={16} className="ind-spin" /> Consultando...</span>;
    case 'erro':
      return <span title={s.erro} style={{ color: '#ef4444', display: 'flex', alignItems: 'center', gap: '6px' }}><AlertTriangle size={16} /> Erro na consulta</span>;
    case 'ok':
      return <span style={{ color: '#10b981', display: 'flex', alignItems: 'center', gap: '6px' }}><CheckCircle size={16} /> Concluído ({(s.duracao || 0).toFixed(0)}s de consulta)</span>;
    default:
      return null;
  }
};

export function PublicarEvolucaoSigpa({ publicadoEm, status, executando, onAtualizar }: Props) {
  return (
    <div className="glass-panel" style={{ padding: '24px', marginTop: '32px', marginBottom: '24px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px', marginBottom: '8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--accent-primary)' }}>
          <TrendingUp size={22} />
          <h3 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 800 }}>Evolução Total SIGPA (painel público)</h3>
        </div>
        <button type="button" onClick={() => onAtualizar(PAINEIS_EVOLUCAO.map(p => p.key))} disabled={executando} className="monitor-btn">
          <RefreshCw size={16} /> Atualizar todos (um por vez)
        </button>
      </div>
      <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '16px' }}>
        Consulta desde a implantação (12/09/2022) até o último mês completo. As consultas são longas: atualize apenas quando necessário.
      </p>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {PAINEIS_EVOLUCAO.map(({ key, titulo }) => {
          const s = status[key] || {};
          const data = publicadoEm[key];
          return (
            <div key={key} style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap', padding: '12px 16px', borderRadius: '10px', background: 'var(--hover-overlay)' }}>
              <div style={{ flex: '1 1 220px' }}>
                <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{titulo}</div>
                {data ? (
                  <div style={{ fontSize: '0.85rem', color: '#10b981', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' }}>
                    <CheckCircle size={14} /> Publicado pela última vez em {new Date(data).toLocaleString('pt-BR')}
                  </div>
                ) : (
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', fontWeight: 600, marginTop: '2px' }}>
                    Ainda não publicado na nuvem.
                  </div>
                )}
              </div>
              <div style={{ flex: '0 0 auto', fontSize: '0.9rem', fontWeight: 600 }}>{renderEstado(s)}</div>
              <button type="button" onClick={() => onAtualizar([key])} disabled={executando} className="monitor-btn">
                <RefreshCw size={14} /> Atualizar
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
