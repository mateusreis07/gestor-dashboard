import { useCallback, useRef, useState } from 'react';
import { GlpiAgentSetupModal } from '../components/Upload/GlpiAgentSetupModal';
import { glpiAgent, versionAtLeast } from '../services/glpiAgent';

// Garante que o agente local esteja aberto (e na versão exigida) antes de executar uma ação.
// Se não estiver, mostra o passo a passo e executa a ação sozinho quando o agente abrir.
export function useLocalAgent(minVersion?: string) {
  const [setup, setSetup] = useState<{ outdated: boolean } | null>(null);
  const pendingAction = useRef<(() => void) | null>(null);

  const runWithAgent = useCallback(async (action: () => void) => {
    const version = await glpiAgent.getVersion();
    if (version && (!minVersion || versionAtLeast(version, minVersion))) {
      action();
      return;
    }
    pendingAction.current = action;
    setSetup({ outdated: !!version });
  }, [minVersion]);

  const handleReady = useCallback(() => {
    setSetup(null);
    const action = pendingAction.current;
    pendingAction.current = null;
    action?.();
  }, []);

  const handleClose = useCallback(() => {
    pendingAction.current = null;
    setSetup(null);
  }, []);

  const agentSetupModal = setup ? (
    <GlpiAgentSetupModal outdated={setup.outdated} minVersion={minVersion} onReady={handleReady} onClose={handleClose} />
  ) : null;

  return { runWithAgent, agentSetupModal };
}
