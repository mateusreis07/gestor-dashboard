import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import {
  Activity, Play, Square, RefreshCw, Zap, Send, List, Code2, Settings, Clock, Loader2, AlertTriangle,
  CheckCircle2, XCircle, Radio, ChevronDown, ChevronUp, Eye, PlugZap,
} from 'lucide-react';
import { ResponsiveContainer, LineChart, Line, YAxis, ReferenceLine, Tooltip } from 'recharts';
import { useMonitor } from '../../context/MonitorContext';
import { useLocalAgent } from '../../hooks/useLocalAgent';
import { SigpaLoginModal } from '../Upload/SigpaLoginModal';
import { glpiAgent, versionAtLeast, sigpaCredentials, SigpaAuthError, AgentOfflineError, AGENT_VERSION_MONITOR } from '../../services/glpiAgent';
import type { SigpaCredentials } from '../../services/glpiAgent';
import { monitorApi } from '../../services/monitorService';
import type { EstadoMonitor, Verificacao } from '../../services/monitorService';
import { CasosModal, VerificacaoModal, HorarioModal } from './MonitorModais';
import { RegistroGlpiModal } from './RegistroGlpiModal';

// Aba "Monitoramento" do painel do time: Monitor SAJMP dentro do gestor.
// O time monitora e consulta (agente local + VPN); o gestor (MANAGER) só visualiza.

const DIAS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];
const hora = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—');
const diaHora = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const tempoDesde = (iso?: string) => {
  if (!iso) return '';
  const mins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, '0')}`;
};
const descreverDias = (dias: number[]) => {
  const s = [...dias].sort().join(',');
  if (s === '0,1,2,3,4') return 'seg a sex';
  if (s === '0,1,2,3,4,5,6') return 'todos os dias';
  return dias.map(d => DIAS[d]).join(', ');
};

const btn = (tipo: 'pri' | 'sec' | 'perigo' = 'sec', mini = false): React.CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', gap: '6px', borderRadius: mini ? '8px' : '10px', fontWeight: 600, cursor: 'pointer',
  padding: mini ? '6px 10px' : '9px 14px', fontSize: mini ? '0.8rem' : '0.875rem',
  border: tipo === 'sec' ? '1px solid #cbd5e1' : 'none',
  background: tipo === 'pri' ? '#2563eb' : tipo === 'perigo' ? '#ef4444' : 'white',
  color: tipo === 'sec' ? '#334155' : 'white',
});

const CORES = {
  OK: { fundo: '#f0fdf4', borda: '#bbf7d0', texto: '#166534', rotulo: 'OK' },
  ALERTA: { fundo: '#fef2f2', borda: '#fecaca', texto: '#b91c1c', rotulo: 'ALERTA' },
  ERRO_CONSULTA: { fundo: '#fffbeb', borda: '#fde68a', texto: '#b45309', rotulo: 'ERRO' },
  NADA: { fundo: '#f8fafc', borda: '#e2e8f0', texto: '#64748b', rotulo: 'SEM DADOS' },
} as const;

export function MonitoramentoTab({ teamId }: { teamId: string }) {
  const mon = useMonitor();
  const [estado, setEstado] = useState<EstadoMonitor | null>(null);
  const [historico, setHistorico] = useState<Record<string, { t: string; q: number | null; s: string }[]>>({});
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const [casosDe, setCasosDe] = useState<string | null>(null);
  const [configDe, setConfigDe] = useState<Verificacao | null>(null);
  const [horarioAberto, setHorarioAberto] = useState(false);
  const [logAberto, setLogAberto] = useState(false);
  const [registroAberto, setRegistroAberto] = useState(false);
  const [, setRelogio] = useState(0);

  const { runWithAgent, agentSetupModal } = useLocalAgent(AGENT_VERSION_MONITOR);
  const [sigpaLogin, setSigpaLogin] = useState<{ error?: string } | null>(null);
  const aposLogin = useRef<((c: SigpaCredentials) => void) | null>(null);

  const carregar = useCallback(async () => {
    try {
      const [e, h] = await Promise.all([monitorApi.estado(teamId), monitorApi.historico(teamId, 7)]);
      setEstado(e);
      setHistorico(h);
      setErro('');
    } catch (err: any) {
      setErro(err?.response?.data?.error || err?.message || 'Não foi possível carregar o monitoramento.');
    }
  }, [teamId]);

  // Recarrega ao abrir, a cada 30 s e sempre que o motor terminar algo
  useEffect(() => { carregar(); }, [carregar, mon.versao]);
  useEffect(() => {
    const id = window.setInterval(() => { carregar(); setRelogio(x => x + 1); }, 30000);
    return () => window.clearInterval(id);
  }, [carregar]);

  const podeEditar = !!estado?.podeEditar;
  const minhaSessao = mon.sessao?.teamId === teamId ? mon.sessao : null;
  const trava = estado?.trava || null;
  const outraPessoa = trava && !trava.dono.endsWith(`@${mon.dono}`) ? trava : null;

  // Pede usuário/senha do SIGPA quando necessário; se forem recusados, pede de novo
  const comSigpa = (acao: (c: SigpaCredentials) => Promise<void>) => runWithAgent(() => {
    const executar = async (c: SigpaCredentials) => {
      try {
        await acao(c);
        sigpaCredentials.save(c);
      } catch (err: any) {
        if (err instanceof SigpaAuthError) {
          sigpaCredentials.clear();
          aposLogin.current = executar;
          setSigpaLogin({ error: err.message });
        } else if (err instanceof AgentOfflineError) {
          setAviso({ tipo: 'erro', texto: 'O agente foi fechado. Abra o agente-glpi.exe e tente de novo.' });
        } else {
          setAviso({ tipo: 'erro', texto: err?.response?.data?.error || err?.message || 'Erro na consulta.' });
        }
      }
    };
    const salvas = sigpaCredentials.get();
    if (salvas) executar(salvas);
    else { aposLogin.current = executar; setSigpaLogin({}); }
  });

  const iniciar = (assumir = false) => comSigpa(async (c) => {
    setAviso(null);
    // valida o acesso antes de assumir o monitoramento
    await mon.consultarAvulsa(teamId, (estado?.verificacoes || []).filter(v => v.ativa).slice(0, 1), c);
    const r = await mon.iniciar(teamId, c, assumir);
    if (!r.ok && r.ocupado) {
      if (confirm(`${r.ocupado.nome} está monitorando desde ${diaHora(r.ocupado.desde)}. Assumir o monitoramento? O monitor da outra pessoa para sozinho em até 1 minuto.`)) {
        await mon.iniciar(teamId, c, true);
      }
    }
    carregar();
  });

  const consultar = (verifs: Verificacao[]) => comSigpa(async (c) => {
    setAviso(null);
    await mon.consultarAvulsa(teamId, verifs, c);
  });

  // Verifica a cadeia toda: agente aberto (e na versão certa) -> VPN -> login no SIGPA.
  // Se o agente estiver fechado ou antigo, abre o mesmo passo a passo da importação.
  const [agente, setAgente] = useState<{ versao: string | null; em: string } | null>(null);
  const [verificando, setVerificando] = useState(false);
  const versaoOk = (v: string | null) => !!v && versionAtLeast(v, AGENT_VERSION_MONITOR);

  const verificarAgente = async () => {
    setAviso(null);
    setVerificando(true);
    const versao = await glpiAgent.getVersion();
    setAgente({ versao, em: new Date().toISOString() });
    setVerificando(false);
    comSigpa(async (c) => {
      setVerificando(true);
      try {
        const v = await glpiAgent.getVersion();
        setAgente({ versao: v, em: new Date().toISOString() });
        const { resultados } = await glpiAgent.runMonitorChecks([{ nome: 'Teste de conexão', sql: 'select 1' }], c);
        if (resultados[0]?.erro) throw new Error(`O SIGPA respondeu com erro: ${resultados[0].erro}`);
        setAviso({ tipo: 'ok', texto: `Tudo certo: agente ${v} aberto, VPN conectada e acesso ao SIGPA funcionando (usuário ${c.user}, ${resultados[0]?.duracaoMs ?? 0} ms).` });
      } finally {
        setVerificando(false);
      }
    });
  };

  // Enquanto esta aba monitora, confere o agente a cada 30 s para avisar se ele fechar
  useEffect(() => {
    if (!minhaSessao) return;
    const conferir = async () => setAgente({ versao: await glpiAgent.getVersion(), em: new Date().toISOString() });
    conferir();
    const id = window.setInterval(conferir, 30000);
    return () => window.clearInterval(id);
  }, [!!minhaSessao]); // eslint-disable-line react-hooks/exhaustive-deps

  // "Atualizar casos agora" do registro: consulta as verificações de ação (não alerta no Teams).
  // Com agente e senha já prontos, espera terminar; senão abre os passos (agente / senha) e segue.
  const atualizarCasosRegistro = async () => {
    const verifs = (estado?.verificacoes || []).filter(v => v.ativa && v.registroGlpi);
    const cred = sigpaCredentials.get();
    if (cred && await glpiAgent.isRunning(AGENT_VERSION_MONITOR)) {
      try {
        await mon.consultarAvulsa(teamId, verifs, cred);
      } catch (err: any) {
        if (err instanceof SigpaAuthError) sigpaCredentials.clear();
        alert(err?.message || 'Não foi possível consultar.');
      }
      return;
    }
    consultar(verifs);
  };

  const testarTeams = async () => {
    setAviso(null);
    try {
      await monitorApi.testarTeams(teamId, sigpaCredentials.get()?.user || 'equipe');
      setAviso({ tipo: 'ok', texto: 'Mensagem de teste enviada ao Teams.' });
    } catch (err: any) {
      setAviso({ tipo: 'erro', texto: err?.response?.data?.error || err?.message });
    }
  };

  if (!estado) {
    return (
      <div style={{ padding: '64px 0', textAlign: 'center', color: erro ? '#b91c1c' : '#64748b' }}>
        {erro || <><Loader2 size={28} className="mon-spin" /><div style={{ marginTop: '12px' }}>Carregando monitoramento...</div></>}
        <style>{`@keyframes mon-spin { to { transform: rotate(360deg); } } .mon-spin { animation: mon-spin 1s linear infinite; }`}</style>
      </div>
    );
  }

  const { config } = estado;
  const emAlerta = estado.verificacoes.filter(v => v.ativa && v.estadoOficial.status === 'ALERTA').length;

  return (
    <div>
      <style>{`@keyframes mon-spin { to { transform: rotate(360deg); } } .mon-spin { animation: mon-spin 1s linear infinite; }`}</style>

      {/* Status do monitoramento */}
      <div style={{ background: 'white', borderRadius: '16px', border: '1px solid #e2e8f0', padding: '20px 24px', marginBottom: '24px', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '16px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: '14px', alignItems: 'flex-start', minWidth: '280px', flex: 1 }}>
            <div style={{ width: '44px', height: '44px', borderRadius: '12px', background: minhaSessao || trava ? '#ecfdf5' : '#f1f5f9', color: minhaSessao || trava ? '#059669' : '#64748b', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <Radio size={24} />
            </div>
            <div>
              <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#0f172a', margin: 0 }}>Monitor SAJMP</h2>
              <div style={{ fontSize: '0.9rem', color: '#334155', marginTop: '4px' }}>
                {minhaSessao ? (
                  <><strong style={{ color: '#059669' }}>● Monitorando nesta aba</strong> desde {diaHora(minhaSessao.desde)} · {minhaSessao.situacao}
                    {minhaSessao.proxima && <> · próximo ciclo às {hora(minhaSessao.proxima)}</>}</>
                ) : trava ? (
                  <><strong style={{ color: '#059669' }}>● {trava.nome}</strong> está monitorando desde {diaHora(trava.desde)} <span style={{ color: '#94a3b8' }}>(último sinal {hora(trava.sinal)})</span></>
                ) : (
                  <><strong style={{ color: '#64748b' }}>○ Ninguém está monitorando agora.</strong></>
                )}
              </div>
              <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '6px', display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
                <span><Clock size={13} style={{ verticalAlign: '-2px' }} /> {config.horario.inicio}–{config.horario.fim}, {descreverDias(config.horario.dias_semana)}, a cada {config.intervaloMin} min</span>
                <span>{estado.teams ? <><CheckCircle2 size={13} color="#059669" style={{ verticalAlign: '-2px' }} /> Teams configurado</> : <><XCircle size={13} color="#b45309" style={{ verticalAlign: '-2px' }} /> Teams não configurado (alertas só na tela)</>}</span>
                {estado.conexao === 'falha' && <span style={{ color: '#b91c1c' }}><AlertTriangle size={13} style={{ verticalAlign: '-2px' }} /> Último ciclo sem conexão com o banco</span>}
                <span>{emAlerta ? <strong style={{ color: '#b91c1c' }}>{emAlerta} em alerta</strong> : 'Nenhuma verificação em alerta'}</span>
                {podeEditar && agente && (
                  versaoOk(agente.versao)
                    ? <span title={`Verificado às ${hora(agente.em)}`}><CheckCircle2 size={13} color="#059669" style={{ verticalAlign: '-2px' }} /> Agente {agente.versao} aberto</span>
                    : agente.versao
                      ? <strong style={{ color: '#b45309' }} title={`Verificado às ${hora(agente.em)}`}><AlertTriangle size={13} style={{ verticalAlign: '-2px' }} /> Agente {agente.versao} desatualizado (precisa da {AGENT_VERSION_MONITOR})</strong>
                      : <strong style={{ color: '#b91c1c' }} title={`Verificado às ${hora(agente.em)}`}><XCircle size={13} style={{ verticalAlign: '-2px' }} /> Agente não encontrado neste computador</strong>
                )}
              </div>
            </div>
          </div>

          {podeEditar ? (
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              {minhaSessao ? (
                <>
                  <button style={btn('pri')} onClick={() => mon.cicloAgora()} title="Roda um ciclo oficial agora: alerta no Teams e grava no histórico, mesmo fora do horário"><Zap size={16} /> Rodar ciclo agora</button>
                  <button style={btn('perigo')} onClick={() => mon.parar()}><Square size={16} /> Parar</button>
                </>
              ) : outraPessoa ? (
                <button style={btn('pri')} onClick={() => iniciar(true)}><Play size={16} /> Assumir monitoramento</button>
              ) : (
                <button style={btn('pri')} onClick={() => iniciar(false)}><Play size={16} /> Iniciar monitoramento</button>
              )}
              <button style={btn()} onClick={() => consultar(estado.verificacoes.filter(v => v.ativa))} disabled={mon.executando.size > 0} title="Consulta todas agora, só para ver (não alerta no Teams)">
                <RefreshCw size={16} /> Consultar todas
              </button>
              <button style={btn('pri')} onClick={() => setRegistroAberto(true)} title="Registrar no GLPI os chamados do monitoramento do dia">
                <Send size={16} /> Registrar no GLPI
              </button>
              <button style={btn()} onClick={verificarAgente} disabled={verificando} title="Confere se o agente está aberto, se a VPN está conectada e se o acesso ao SIGPA funciona">
                {verificando ? <Loader2 size={16} className="mon-spin" /> : <PlugZap size={16} />} Verificar agente
              </button>
              <button style={btn()} onClick={testarTeams} title="Envia uma mensagem de teste ao canal do Teams"><Send size={16} /> Testar Teams</button>
              <button style={btn()} onClick={() => setHorarioAberto(true)} title="Horário e intervalo do monitoramento"><Settings size={16} /></button>
            </div>
          ) : (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.85rem', color: '#64748b', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '8px 12px' }}>
              <Eye size={16} /> Somente visualização
            </span>
          )}
        </div>

        {minhaSessao && agente && !versaoOk(agente.versao) && (
          <div style={{ marginTop: '14px', padding: '12px 14px', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', fontSize: '0.875rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <AlertTriangle size={18} />
            {agente.versao ? 'O agente aberto está desatualizado: os ciclos não vão rodar.' : 'O agente não está respondendo: os ciclos não estão rodando.'}
            <button style={{ ...btn('perigo', true), marginLeft: 'auto' }} onClick={verificarAgente}><PlugZap size={14} /> Verificar e reabrir</button>
          </div>
        )}
        {minhaSessao && (
          <div style={{ marginTop: '14px', padding: '10px 14px', borderRadius: '10px', background: '#eff6ff', color: '#1e40af', fontSize: '0.85rem' }}>
            Deixe o gestor aberto neste navegador enquanto monitora: pode trocar de aba do painel e minimizar, mas não feche nem recarregue a página. O agente e a VPN também precisam continuar ligados.
          </div>
        )}
        {aviso && (
          <div style={{ marginTop: '14px', padding: '10px 14px', borderRadius: '10px', fontSize: '0.875rem', fontWeight: 600, background: aviso.tipo === 'ok' ? '#f0fdf4' : '#fef2f2', color: aviso.tipo === 'ok' ? '#166534' : '#b91c1c' }}>
            {aviso.texto}
          </div>
        )}
      </div>

      {/* Verificações */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '20px' }}>
        {estado.verificacoes.map(v => {
          const r = v.resultado;
          const chave = (r?.status || 'NADA') as keyof typeof CORES;
          const cor = CORES[chave] || CORES.NADA;
          const rodando = mon.executando.has(v.nome);
          const hist = (historico[v.nome] || []).map(p => ({ t: p.t, q: p.q }));
          const emAlertaOficial = v.estadoOficial.status === 'ALERTA';
          return (
            <article key={v.id} style={{ background: 'white', borderRadius: '16px', border: `1px solid ${emAlertaOficial ? '#fecaca' : '#e2e8f0'}`, padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '10px', opacity: v.ativa ? 1 : 0.55, boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'flex-start' }}>
                <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#0f172a', margin: 0, lineHeight: 1.35 }}>{v.nome}</h3>
                {rodando ? <Loader2 size={18} className="mon-spin" color="#2563eb" /> : (
                  <span style={{ fontSize: '0.7rem', fontWeight: 800, letterSpacing: '0.5px', padding: '3px 8px', borderRadius: '999px', background: cor.fundo, color: cor.texto, border: `1px solid ${cor.borda}`, whiteSpace: 'nowrap' }}>
                    {v.ativa ? cor.rotulo : 'INATIVA'}
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px' }}>
                <span style={{ fontSize: '2.2rem', fontWeight: 800, color: chave === 'ALERTA' ? '#b91c1c' : '#0f172a', lineHeight: 1 }}>
                  {r ? (r.quantidade ?? '—') : '—'}
                </span>
                <span style={{ fontSize: '0.8rem', color: '#64748b' }}>{v.condicao}</span>
              </div>

              {emAlertaOficial && v.estadoOficial.desde && (
                <div style={{ fontSize: '0.8rem', color: '#b91c1c', fontWeight: 600 }}>
                  <AlertTriangle size={13} style={{ verticalAlign: '-2px' }} /> Em alerta há {tempoDesde(v.estadoOficial.desde)} (desde {diaHora(v.estadoOficial.desde)})
                </div>
              )}
              {r?.erro && <div style={{ fontSize: '0.8rem', color: '#b45309', wordBreak: 'break-word' }}>Erro: {r.erro}</div>}

              {v.descricao && <p style={{ fontSize: '0.85rem', color: '#475569', margin: 0, lineHeight: 1.45 }}>{v.descricao}</p>}
              {v.acao && (
                <p style={{ fontSize: '0.8rem', color: chave === 'ALERTA' ? '#7f1d1d' : '#64748b', margin: 0, lineHeight: 1.45, background: chave === 'ALERTA' ? '#fef2f2' : 'transparent', padding: chave === 'ALERTA' ? '8px 10px' : 0, borderRadius: '8px' }}>
                  <strong>O que fazer:</strong> {v.acao}
                </p>
              )}

              {hist.length > 1 && (
                <div style={{ height: '56px' }} title="Últimos 7 dias (ciclos oficiais)">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={hist} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
                      <YAxis hide domain={[0, 'auto']} />
                      {v.tipoLimite !== 'minimo' && <ReferenceLine y={v.limite} stroke="#fca5a5" strokeDasharray="4 3" />}
                      <Tooltip formatter={(q: any) => [q, 'Casos']} labelFormatter={(_: any, p: any) => diaHora(p?.[0]?.payload?.t)} contentStyle={{ fontSize: '0.75rem', borderRadius: '8px' }} />
                      <Line type="monotone" dataKey="q" stroke="#6366f1" strokeWidth={2} dot={false} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}

              <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
                {r ? <>Última: {diaHora(r.executadoEm)} · {r.origem}{r.executadoPor ? ` (${r.executadoPor})` : ''} · {(r.duracaoMs / 1000).toFixed(1)}s</> : 'Ainda não consultada.'}
              </div>

              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: 'auto' }}>
                {podeEditar && (
                  <button style={btn('sec', true)} onClick={() => consultar([v])} disabled={rodando} title="Consulta agora, só para ver (não alerta no Teams)">
                    <RefreshCw size={14} /> Consultar agora
                  </button>
                )}
                <button style={btn('sec', true)} onClick={() => setCasosDe(v.nome)} disabled={!r?.quantidade}><List size={14} /> Ver casos</button>
                <button style={btn('sec', true)} onClick={() => setConfigDe(v)}>{podeEditar ? <><Settings size={14} /> Configurar</> : <><Code2 size={14} /> SQL</>}</button>
              </div>
            </article>
          );
        })}
      </div>

      {/* Atividade desta aba */}
      {mon.log.length > 0 && (
        <div style={{ background: 'white', borderRadius: '16px', border: '1px solid #e2e8f0', marginTop: '24px' }}>
          <button onClick={() => setLogAberto(!logAberto)} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '8px', padding: '14px 20px', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700, color: '#334155', fontSize: '0.9rem' }}>
            <Activity size={16} /> Atividade nesta aba ({mon.log.length}) <span style={{ marginLeft: 'auto' }}>{logAberto ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</span>
          </button>
          {logAberto && (
            <ul style={{ listStyle: 'none', margin: 0, padding: '0 20px 16px', maxHeight: '280px', overflow: 'auto', fontSize: '0.8rem' }}>
              {mon.log.map((l, i) => (
                <li key={i} style={{ padding: '4px 0', borderTop: i ? '1px solid #f1f5f9' : 'none', color: l.tipo === 'erro' ? '#b91c1c' : l.tipo === 'alerta' ? '#b45309' : '#334155' }}>
                  <span style={{ color: '#94a3b8', marginRight: '8px' }}>{l.quando}</span>{l.msg}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {casosDe && <CasosModal teamId={teamId} verificacao={casosDe} onClose={() => setCasosDe(null)} />}
      {configDe && <VerificacaoModal teamId={teamId} verificacao={configDe} podeEditar={podeEditar} onClose={() => setConfigDe(null)} onSalvo={carregar} />}
      {horarioAberto && <HorarioModal teamId={teamId} intervaloMin={config.intervaloMin} horario={config.horario} onClose={() => setHorarioAberto(false)} onSalvo={carregar} />}
      {registroAberto && (
        <RegistroGlpiModal
          teamId={teamId}
          responsavel={minhaSessao ? (trava?.nome || sigpaCredentials.get()?.user || 'Equipe') : (sigpaCredentials.get()?.user || trava?.nome || 'Equipe')}
          onClose={() => { setRegistroAberto(false); carregar(); }}
          onAtualizarCasos={atualizarCasosRegistro}
        />
      )}
      {agentSetupModal}
      {sigpaLogin && (
        <SigpaLoginModal
          error={sigpaLogin.error}
          onClose={() => { setSigpaLogin(null); aposLogin.current = null; }}
          onSubmit={(c) => { setSigpaLogin(null); const a = aposLogin.current; aposLogin.current = null; a?.(c); }}
        />
      )}
    </div>
  );
}
