import React, { useEffect, useState } from 'react';
import { Download, X, Loader2, CheckCircle, ShieldAlert, MonitorPlay, Wifi } from 'lucide-react';
import { glpiAgent, AGENT_DOWNLOAD_URL } from '../../services/glpiAgent';

interface Props {
  onClose: () => void;
  // chamado assim que o agente for detectado
  onReady: () => void;
  // versão mínima exigida pela ação (ex.: consultas do SIGPA)
  minVersion?: string;
  // já existe um agente aberto, mas numa versão antiga
  outdated?: boolean;
}

const POLL_MS = 2000;

const Step: React.FC<{ n: number; icon: React.ReactNode; title: string; children: React.ReactNode }> = ({ n, icon, title, children }) => (
  <li style={{ display: 'flex', gap: '14px', padding: '14px 0', borderTop: n > 1 ? '1px solid #f1f5f9' : 'none' }}>
    <div style={{
      width: '32px', height: '32px', borderRadius: '10px', background: '#eff6ff', color: '#2563eb',
      display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontWeight: 700, fontSize: '0.9rem'
    }}>{n}</div>
    <div style={{ flex: 1 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, color: '#0f172a', marginBottom: '4px' }}>
        {icon}{title}
      </div>
      <div style={{ fontSize: '0.875rem', color: '#475569', lineHeight: 1.55 }}>{children}</div>
    </div>
  </li>
);

const Kbd: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <strong style={{ background: '#f1f5f9', border: '1px solid #e2e8f0', borderRadius: '6px', padding: '1px 6px', color: '#0f172a', whiteSpace: 'nowrap' }}>{children}</strong>
);

export const GlpiAgentSetupModal: React.FC<Props> = ({ onClose, onReady, minVersion, outdated }) => {
  const [found, setFound] = useState(false);

  // Fica verificando se o agente abriu; quando abrir, segue sozinho com a atualização
  useEffect(() => {
    let active = true;
    const check = async () => {
      if (!active) return;
      if (await glpiAgent.isRunning(minVersion)) {
        if (!active) return;
        setFound(true);
        setTimeout(() => active && onReady(), 900);
        return;
      }
      timer = window.setTimeout(check, POLL_MS);
    };
    let timer = window.setTimeout(check, POLL_MS);
    return () => { active = false; window.clearTimeout(timer); };
  }, [onReady, minVersion]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      role="dialog" aria-modal="true" aria-labelledby="glpi-agent-title"
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', zIndex: 1000 }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ background: 'white', borderRadius: '20px', width: '100%', maxWidth: '560px', maxHeight: '92vh', overflowY: 'auto', boxShadow: '0 20px 50px rgba(0,0,0,0.25)' }}
      >
        <div style={{ padding: '24px 28px 8px', display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
          <div style={{ flex: 1 }}>
            <h2 id="glpi-agent-title" style={{ fontSize: '1.25rem', fontWeight: 700, color: '#0f172a', margin: 0 }}>
              {outdated ? 'Atualize o Agente GLPI' : 'Abra o Agente GLPI'}
            </h2>
            {outdated ? (
              <p style={{ fontSize: '0.9rem', color: '#64748b', margin: '6px 0 0', lineHeight: 1.5 }}>
                O agente aberto neste computador é de uma versão antiga e não faz esta consulta.
                <strong> Feche a janela preta do agente</strong> e baixe a versão nova abaixo (substitua o arquivo antigo).
              </p>
            ) : (
              <p style={{ fontSize: '0.9rem', color: '#64748b', margin: '6px 0 0', lineHeight: 1.5 }}>
                Para buscar os dados direto do GLPI e do SIGPA, este computador precisa estar na <strong>VPN</strong> e com o agente aberto.
                Já usou antes? É só abrir o <Kbd>agente-glpi.exe</Kbd> de novo (passo 2).
              </p>
            )}
          </div>
          <button onClick={onClose} title="Fechar" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: '4px' }}>
            <X size={20} />
          </button>
        </div>

        <ol style={{ listStyle: 'none', margin: 0, padding: '8px 28px' }}>
          <Step n={1} icon={<Download size={16} />} title={outdated ? 'Baixe a versão nova do agente' : 'Baixe o agente (só na primeira vez)'}>
            <a
              href={AGENT_DOWNLOAD_URL}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: '8px', margin: '6px 0 8px',
                background: '#2563eb', color: 'white', padding: '9px 16px', borderRadius: '10px', fontWeight: 600, textDecoration: 'none'
              }}
            >
              <Download size={16} /> Baixar agente-glpi.exe
            </a>
            <div>Se o navegador avisar que o arquivo "não é baixado com frequência", clique em <Kbd>Manter</Kbd> (no Edge: <Kbd>...</Kbd> → <Kbd>Manter</Kbd> → <Kbd>Manter mesmo assim</Kbd>).</div>
          </Step>

          <Step n={2} icon={<ShieldAlert size={16} />} title="Abra o arquivo baixado">
            Clique no arquivo na lista de downloads do navegador (ou abra a pasta <Kbd>Downloads</Kbd>).
            Se aparecer <em>"O Windows protegeu o computador"</em>, clique em <Kbd>Mais informações</Kbd> e depois em <Kbd>Executar assim mesmo</Kbd>.
          </Step>

          <Step n={3} icon={<MonitorPlay size={16} />} title="Deixe a janela do agente aberta">
            Vai abrir uma janela preta escrita <em>"Agente GLPI rodando"</em>. Pode minimizar, mas não feche enquanto atualiza o painel.
          </Step>

          <Step n={4} icon={<Wifi size={16} />} title="Permita o acesso, se o navegador pedir">
            O Chrome/Edge pode perguntar se este site pode acessar dispositivos da rede local. Clique em <Kbd>Permitir</Kbd>.
          </Step>
        </ol>

        <div style={{
          margin: '8px 28px 24px', padding: '14px 16px', borderRadius: '12px',
          background: found ? '#f0fdf4' : '#f8fafc', border: `1px solid ${found ? '#bbf7d0' : '#e2e8f0'}`,
          display: 'flex', alignItems: 'center', gap: '10px', color: found ? '#166534' : '#475569', fontWeight: 600, fontSize: '0.9rem'
        }} aria-live="polite">
          {found
            ? <><CheckCircle size={18} /> Agente encontrado! Atualizando os dados...</>
            : <><Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} /> Aguardando o agente abrir... a atualização continua sozinha.</>}
        </div>
        <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
      </div>
    </div>
  );
};
