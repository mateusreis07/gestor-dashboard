import { useCallback, useRef, useState } from 'react';
import { GlpiAgentSetupModal } from '../components/Upload/GlpiAgentSetupModal';
import { glpiAgent, versionAtLeast } from '../services/glpiAgent';

// Garante que o agente local esteja aberto (e na versão exigida) antes de executar uma ação.
// Se não estiver, mostra o passo a passo e executa a ação sozinho quando o agente abrir.
export function useLocalAgent(minVersion?: string) {
  const [setup, setSetup] = useState<{ outdated: boolean } | null>(null);
  const pendingAction = useRef<(() => void) | null>(null);
  const pendingCancel = useRef<(() => void) | null>(null);

  // onCancel: chamado se a pessoa fechar o passo a passo sem abrir o agente
  const runWithAgent = useCallback(async (action: () => void, onCancel?: () => void) => {
    const version = await glpiAgent.getVersion();
    if (version && (!minVersion || versionAtLeast(version, minVersion))) {
      action();
      return;
    }
    pendingAction.current = action;
    pendingCancel.current = onCancel || null;
    setSetup({ outdated: !!version });
  }, [minVersion]);

  const handleReady = useCallback(() => {
    setSetup(null);
    const action = pendingAction.current;
    pendingAction.current = null;
    pendingCancel.current = null;
    action?.();
  }, []);

  const handleClose = useCallback(() => {
    pendingAction.current = null;
    const cancel = pendingCancel.current;
    pendingCancel.current = null;
    cancel?.();
    setSetup(null);
  }, []);

  const agentSetupModal = setup ? (
    <GlpiAgentSetupModal outdated={setup.outdated} minVersion={minVersion} onReady={handleReady} onClose={handleClose} />
  ) : null;

  return { runWithAgent, agentSetupModal };
}
