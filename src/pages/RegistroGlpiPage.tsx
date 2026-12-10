import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { RegistroGlpiModal } from '../components/Monitor/RegistroGlpiModal';
import { SigpaLoginModal } from '../components/Upload/SigpaLoginModal';
import { useLocalAgent } from '../hooks/useLocalAgent';
import { useMonitor } from '../context/MonitorContext';
import { monitorApi } from '../services/monitorService';
import { sigpaCredentials, SigpaAuthError, AgentOfflineError, AGENT_VERSION_MONITOR } from '../services/glpiAgent';
import type { SigpaCredentials } from '../services/glpiAgent';

// Registro do monitoramento no GLPI em uma aba própria do navegador (aberta pela aba Monitoramento).
export function RegistroGlpiPage() {
  const { teamId = '' } = useParams<{ teamId: string }>();
  const navigate = useNavigate();
  const mon = useMonitor();
  const [responsavel, setResponsavel] = useState(sigpaCredentials.get()?.user || 'Equipe');
  const [erro, setErro] = useState('');

  const { runWithAgent, agentSetupModal } = useLocalAgent(AGENT_VERSION_MONITOR);
  const [sigpaLogin, setSigpaLogin] = useState<{ error?: string } | null>(null);
  const aposLogin = useRef<((c: SigpaCredentials | null) => void) | null>(null);

  useEffect(() => {
    document.title = 'Registro no GLPI – Monitoramento';
    monitorApi.estado(teamId)
      .then(e => {
        if (!e.podeEditar) setErro('Somente o time pode registrar os chamados do monitoramento.');
        const nome = sigpaCredentials.get()?.user || e.trava?.nome;
        if (nome) setResponsavel(nome);
      })
      .catch(err => setErro(err?.response?.data?.error || err?.message || 'Não foi possível carregar o monitoramento.'));
  }, [teamId]);

  // "Atualizar casos agora": consulta as verificações de ação no agente (não alerta no Teams).
  // Resolve quando termina ou quando a pessoa desiste (fecha o passo a passo ou o login do SIGPA).
  const atualizarCasos = useCallback(() => new Promise<void>((resolve) => {
    runWithAgent(async () => {
      let verifs;
      try {
        verifs = (await monitorApi.estado(teamId)).verificacoes.filter(v => v.ativa && v.registroGlpi);
      } catch (err: any) {
        setErro(err?.response?.data?.error || err?.message || 'Erro ao carregar as verificações.');
        resolve();
        return;
      }
      const executar = async (c: SigpaCredentials | null) => {
        if (!c) { resolve(); return; }
        try {
          await mon.consultarAvulsa(teamId, verifs, c);
          sigpaCredentials.save(c);
          setResponsavel(c.user);
          resolve();
        } catch (err: any) {
          if (err instanceof SigpaAuthError) {
            sigpaCredentials.clear();
            aposLogin.current = executar;
            setSigpaLogin({ error: err.message });
            return;
          }
          setErro(err instanceof AgentOfflineError ? 'O agente foi fechado. Abra o agente-glpi.exe e tente de novo.' : err?.response?.data?.error || err?.message || 'Erro na consulta.');
          resolve();
        }
      };
      const salvas = sigpaCredentials.get();
      if (salvas) executar(salvas);
      else { aposLogin.current = executar; setSigpaLogin({}); }
    }, resolve);
  }), [teamId, runWithAgent, mon]);

  const fechar = () => {
    window.close();
    // se o navegador não deixar fechar (aba não foi aberta pelo painel), volta para o monitoramento
    window.setTimeout(() => navigate(`/app/team/${teamId}/monitoramento`), 150);
  };

  return (
    <>
      <style>{`@keyframes mon-spin { to { transform: rotate(360deg); } } .mon-spin { animation: mon-spin 1s linear infinite; } body { background: #f1f5f9; }`}</style>
      {erro && (
        <div style={{ maxWidth: '1100px', margin: '16px auto 0', padding: '12px 16px', borderRadius: '10px', background: '#fef2f2', color: '#b91c1c', fontWeight: 600 }}>
          {erro}
        </div>
      )}
      <RegistroGlpiModal pagina teamId={teamId} responsavel={responsavel} onClose={fechar} onAtualizarCasos={atualizarCasos} />
      {agentSetupModal}
      {sigpaLogin && (
        <SigpaLoginModal
          error={sigpaLogin.error}
          onClose={() => { setSigpaLogin(null); const a = aposLogin.current; aposLogin.current = null; a?.(null); }}
          onSubmit={(c) => { setSigpaLogin(null); const a = aposLogin.current; aposLogin.current = null; a?.(c); }}
        />
      )}
    </>
  );
}
