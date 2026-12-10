import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { glpiAgent, AgentOfflineError, SigpaAuthError } from '../services/glpiAgent';
import type { SigpaCredentials } from '../services/glpiAgent';
import { monitorApi, paraEnvio, dentroDoHorario } from '../services/monitorService';
import type { EstadoMonitor, Verificacao } from '../services/monitorService';

// Motor do Monitor SAJMP. Fica no nível do app para o monitoramento continuar enquanto a pessoa
// navega entre as abas do gestor. Só uma aba monitora por vez (trava no servidor, renovada a cada minuto).
// As consultas rodam no agente local (VPN); alertas no Teams e histórico ficam no servidor.

export type LogItem = { quando: string; tipo: 'info' | 'alerta' | 'erro'; msg: string };

type Sessao = {
  teamId: string;
  desde: string;
  situacao: string;
  ultima: string | null;
  proxima: string | null;
};

type MonitorCtx = {
  // id desta aba: a trava pertence a esta aba quando trava.dono termina com "@<dono>"
  dono: string;
  sessao: Sessao | null;
  executando: Set<string>;
  log: LogItem[];
  versao: number; // muda quando há dados novos no servidor (a tela recarrega)
  iniciar: (teamId: string, cred: SigpaCredentials, assumir: boolean) => Promise<{ ok: boolean; ocupado?: { nome: string; desde: string } }>;
  parar: (motivo?: string) => Promise<void>;
  cicloAgora: () => void;
  consultarAvulsa: (teamId: string, verifs: Verificacao[], cred: SigpaCredentials) => Promise<void>;
  registrar: (msg: string, tipo?: LogItem['tipo']) => void;
};

const Ctx = createContext<MonitorCtx | null>(null);

const TICK_MS = 15000;
const SINAL_MS = 60000;

// Identifica esta aba do navegador (a mesma pessoa pode ter várias abas abertas)
const idDaAba = () => {
  try {
    let id = sessionStorage.getItem('gestor_monitor_aba');
    if (!id) {
      id = Math.random().toString(36).slice(2, 10);
      sessionStorage.setItem('gestor_monitor_aba', id);
    }
    return id;
  } catch {
    return Math.random().toString(36).slice(2, 10);
  }
};

const agoraTxt = () => new Date().toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function MonitorProvider({ children }: { children: React.ReactNode }) {
  const aba = useRef(idDaAba()).current;
  const [sessao, setSessao] = useState<Sessao | null>(null);
  const [executando, setExecutando] = useState<Set<string>>(new Set());
  const [log, setLog] = useState<LogItem[]>([]);
  const [versao, setVersao] = useState(0);

  // Dados do monitoramento ativo (refs: usados dentro do temporizador)
  const ativo = useRef<{ teamId: string; cred: SigpaCredentials; donoTrava: string; desde: string } | null>(null);
  const proxima = useRef(0);
  const ultimoSinal = useRef(0);
  const forcar = useRef(false);
  const rodando = useRef(false);

  const dono = `${aba}`;
  const donoDe = (cred: SigpaCredentials) => `${cred.user}@${aba}`;

  const registrar = useCallback((msg: string, tipo: LogItem['tipo'] = 'info') => {
    setLog(prev => [{ quando: agoraTxt(), tipo, msg }, ...prev].slice(0, 200));
  }, []);

  const marcarExecutando = (nomes: string[], sim: boolean) => setExecutando(prev => {
    const n = new Set(prev);
    nomes.forEach(x => (sim ? n.add(x) : n.delete(x)));
    return n;
  });

  const atualizarSessao = (dados: Partial<Sessao>) => setSessao(prev => (prev ? { ...prev, ...dados } : prev));

  const encerrarLocal = useCallback(() => {
    ativo.current = null;
    proxima.current = 0;
    setSessao(null);
    setExecutando(new Set());
  }, []);

  const parar = useCallback(async (motivo = 'pelo painel') => {
    const a = ativo.current;
    encerrarLocal();
    if (!a) return;
    registrar(`Monitoramento parado (${motivo}).`);
    try { await monitorApi.trava(a.teamId, 'liberar', { dono: a.donoTrava }); } catch { /* a trava vence sozinha */ }
    setVersao(v => v + 1);
  }, [encerrarLocal, registrar]);

  // Um ciclo oficial: consulta no agente, envia ao gestor (histórico, casos, alertas no Teams)
  const rodarCiclo = useCallback(async () => {
    const a = ativo.current;
    if (!a || rodando.current) return;
    rodando.current = true;
    atualizarSessao({ situacao: 'executando ciclo' });
    let estado: EstadoMonitor | null = null;
    try {
      estado = await monitorApi.estado(a.teamId);
      const verifs = estado.verificacoes.filter(v => v.ativa);
      marcarExecutando(verifs.map(v => v.nome), true);
      let resultados;
      try {
        resultados = (await glpiAgent.runMonitorChecks(
          verifs.map(v => ({ nome: v.nome, sql: v.sql, campoLotacao: v.registroGlpi?.campo_lotacao })), a.cred)).resultados;
      } catch (err: any) {
        const motivo = err instanceof AgentOfflineError ? 'O agente (agente-glpi.exe) não está aberto.'
          : err instanceof SigpaAuthError ? 'O SIGPA recusou o usuário/senha.'
          : err?.message || 'Falha ao conectar ao banco.';
        registrar(`Ciclo não executado: ${motivo}`, 'erro');
        try { await monitorApi.falhaConexao(a.teamId, a.cred.user, motivo); } catch { /* sem rede com o gestor */ }
        if (err instanceof SigpaAuthError) await parar('senha do SIGPA recusada');
        return;
      }
      const porNome = new Map(verifs.map(v => [v.nome, v]));
      const r = await monitorApi.enviarResultados(a.teamId, {
        origem: 'monitor', dono: a.donoTrava, responsavel: a.cred.user,
        resultados: resultados.map(x => paraEnvio(x, porNome.get(x.nome))),
      });
      const emAlerta: string[] = r.emAlerta || [];
      registrar(`Ciclo concluído: ${emAlerta.length} em alerta${emAlerta.length ? ` (${emAlerta.join(', ')})` : ''}.`
        + (r.teams === false ? ' Atenção: o alerta não foi enviado ao Teams.' : ''), emAlerta.length ? 'alerta' : 'info');
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.message || 'erro';
      registrar(`Erro no ciclo: ${msg}`, 'erro');
      if (err?.response?.status === 409) await parar('outra pessoa assumiu');
    } finally {
      rodando.current = false;
      setExecutando(new Set());
      if (ativo.current) {
        const intervalo = (estado?.config.intervaloMin || 30) * 60000;
        proxima.current = Date.now() + intervalo;
        atualizarSessao({ situacao: 'aguardando próximo ciclo', ultima: new Date().toISOString(), proxima: new Date(proxima.current).toISOString() });
      }
      setVersao(v => v + 1);
    }
  }, [parar, registrar]);

  // Temporizador: renova a trava e dispara os ciclos no horário
  useEffect(() => {
    const tick = async () => {
      const a = ativo.current;
      if (!a) return;
      const agora = Date.now();
      if (agora - ultimoSinal.current >= SINAL_MS) {
        ultimoSinal.current = agora;
        try {
          const s = await monitorApi.trava(a.teamId, 'sinal', { dono: a.donoTrava });
          if (s.perdeu) {
            registrar(s.trava ? `${s.trava.nome} assumiu o monitoramento. O monitoramento desta aba foi parado.` : 'A trava do monitoramento venceu. Inicie de novo.', 'alerta');
            encerrarLocal();
            setVersao(v => v + 1);
            return;
          }
        } catch { /* falha de rede momentânea: tenta no próximo sinal */ }
      }
      if (rodando.current || agora < proxima.current) return;
      try {
        const estado = await monitorApi.estado(a.teamId);
        if (forcar.current || dentroDoHorario(estado.config.horario, estado.config.fuso)) {
          forcar.current = false;
          await rodarCiclo();
        } else {
          proxima.current = agora + estado.config.intervaloMin * 60000;
          atualizarSessao({ situacao: 'fora do horário de monitoramento', ultima: new Date().toISOString(), proxima: new Date(proxima.current).toISOString() });
        }
      } catch (err: any) {
        registrar(`Não foi possível falar com o gestor: ${err?.message || 'erro'}`, 'erro');
      }
    };
    const id = window.setInterval(tick, TICK_MS);
    return () => window.clearInterval(id);
  }, [rodarCiclo, encerrarLocal, registrar]);

  // Fechar/recarregar a página com o monitoramento ativo: pede confirmação e tenta liberar a trava
  useEffect(() => {
    const antes = (e: BeforeUnloadEvent) => {
      if (!ativo.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    const saiu = () => {
      const a = ativo.current;
      if (!a) return;
      const token = localStorage.getItem('token');
      const base = import.meta.env.VITE_API_URL || 'http://localhost:3001/api';
      fetch(`${base}/monitor/${a.teamId}/trava/liberar`, {
        method: 'POST', keepalive: true,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ dono: a.donoTrava }),
      }).catch(() => {});
    };
    window.addEventListener('beforeunload', antes);
    window.addEventListener('pagehide', saiu);
    return () => {
      window.removeEventListener('beforeunload', antes);
      window.removeEventListener('pagehide', saiu);
    };
  }, []);

  const iniciar = useCallback(async (teamId: string, cred: SigpaCredentials, assumir: boolean) => {
    const donoTrava = donoDe(cred);
    try {
      const r = await monitorApi.trava(teamId, 'iniciar', { dono: donoTrava, nome: cred.user, assumir });
      if (r.assumidoDe) registrar(`Monitoramento assumido de ${r.assumidoDe.nome}.`, 'alerta');
      const desde = r.trava?.desde || new Date().toISOString();
      ativo.current = { teamId, cred, donoTrava, desde };
      ultimoSinal.current = Date.now();
      proxima.current = 0; // primeiro ciclo já no próximo tique
      setSessao({ teamId, desde, situacao: 'iniciando', ultima: null, proxima: null });
      registrar('Monitoramento automático iniciado.');
      setVersao(v => v + 1);
      return { ok: true };
    } catch (err: any) {
      if (err?.response?.status === 409) return { ok: false, ocupado: err.response.data?.ocupado };
      throw err;
    }
  }, [registrar]); // eslint-disable-line react-hooks/exhaustive-deps

  const cicloAgora = useCallback(() => {
    if (!ativo.current) return;
    if (rodando.current) {
      registrar('Já tem um ciclo em andamento. Aguarde terminar.', 'alerta');
      return;
    }
    forcar.current = true;
    proxima.current = 0;
    registrar('Ciclo manual solicitado (roda mesmo fora do horário).');
  }, [registrar]);

  // Consulta avulsa: só mostra (não alerta no Teams nem grava histórico)
  const consultarAvulsa = useCallback(async (teamId: string, verifs: Verificacao[], cred: SigpaCredentials) => {
    const nomes = verifs.map(v => v.nome);
    marcarExecutando(nomes, true);
    try {
      const { resultados } = await glpiAgent.runMonitorChecks(
        verifs.map(v => ({ nome: v.nome, sql: v.sql, campoLotacao: v.registroGlpi?.campo_lotacao })), cred);
      const porNome = new Map(verifs.map(v => [v.nome, v]));
      await monitorApi.enviarResultados(teamId, {
        origem: 'consulta avulsa', dono: ativo.current?.donoTrava || donoDe(cred), responsavel: cred.user,
        resultados: resultados.map(x => paraEnvio(x, porNome.get(x.nome))),
      });
      for (const r of resultados) {
        registrar(`${r.nome}: ${r.erro ? `erro (${r.erro})` : r.quantidade} (${(r.duracaoMs / 1000).toFixed(1)}s)`, r.erro ? 'erro' : 'info');
      }
    } finally {
      marcarExecutando(nomes, false);
      setVersao(v => v + 1);
    }
  }, [registrar]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Ctx.Provider value={{ dono, sessao, executando, log, versao, iniciar, parar, cicloAgora, consultarAvulsa, registrar }}>
      {children}
    </Ctx.Provider>
  );
}

export const useMonitor = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('useMonitor fora do MonitorProvider');
  return c;
};
