import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { X, RefreshCw, Loader2, Send, ChevronRight, ExternalLink, AlertTriangle } from 'lucide-react';
import { useLocalAgent } from '../../hooks/useLocalAgent';
import { glpiAgent, AGENT_VERSION_GLPI, AgentOfflineError } from '../../services/glpiAgent';
import { monitorApi } from '../../services/monitorService';
import type { PreviaGlpi, GrupoPrevia, CasoPrevia, Selecionado } from '../../services/monitorService';

// Registro do monitoramento diário no GLPI (portado do painel do MonitorSAJMP).
// Os chamados são criados pelo agente local com o login do analista; cada chamado é anotado
// no gestor assim que é criado, para nunca ser registrado em dobro.

const hojeBelem = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());
const hora = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
const chaveSel = (verificacao: string, chave: string) => `${verificacao}\u0000${chave}`;
const USUARIO_KEY = 'gestor_glpi_usuario';

const lerUsuario = () => { try { return localStorage.getItem(USUARIO_KEY) || ''; } catch { return ''; } };
const salvarUsuario = (u: string) => { try { localStorage.setItem(USUARIO_KEY, u); } catch { /* sem storage */ } };

type PillTipo = 'ok' | 'idle' | 'n2' | 'reg' | 'warn';
const PILL: Record<PillTipo, React.CSSProperties> = {
  ok: { background: '#dcfce7', color: '#166534' },
  idle: { background: '#f1f5f9', color: '#475569' },
  n2: { background: '#ede9fe', color: '#5b21b6' },
  reg: { background: '#e0f2fe', color: '#075985' },
  warn: { background: '#fef3c7', color: '#92400e' },
};
const Pill = ({ tipo, children }: { tipo: PillTipo; children: React.ReactNode }) => (
  <span style={{ ...PILL[tipo], fontSize: '0.72rem', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', whiteSpace: 'nowrap' }}>{children}</span>
);
const btn = (pri = false, mini = false): React.CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', gap: '6px', borderRadius: '8px', fontWeight: 600, cursor: 'pointer',
  padding: mini ? '4px 10px' : '8px 14px', fontSize: mini ? '0.78rem' : '0.85rem',
  border: pri ? 'none' : '1px solid #cbd5e1', background: pri ? '#2563eb' : 'white', color: pri ? 'white' : '#334155',
});
const secao: React.CSSProperties = { border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px 16px', marginBottom: '14px' };
const titulo3: React.CSSProperties = { fontSize: '0.95rem', fontWeight: 700, color: '#0f172a', margin: '0 0 8px' };
const campo: React.CSSProperties = { width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.9rem', boxSizing: 'border-box', fontFamily: 'inherit' };

interface Props {
  teamId: string;
  responsavel: string;
  onClose: () => void;
  // consulta agora as verificações de ação (não alerta no Teams) para ver o que já foi ajustado
  onAtualizarCasos: () => Promise<void>;
  // true: ocupa a página inteira (aba própria do navegador) em vez de abrir como janela sobreposta
  pagina?: boolean;
}

export function RegistroGlpiModal({ teamId, responsavel, onClose, onAtualizarCasos, pagina = false }: Props) {
  const [data, setData] = useState(hojeBelem());
  const [previa, setPrevia] = useState<PreviaGlpi | null>(null);
  const [erro, setErro] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [incluirMon, setIncluirMon] = useState(true);
  const [descricao, setDescricao] = useState('');
  const descEditada = useRef(false);
  const [resumo, setResumo] = useState<{ total: number; n_monitoramento: number; n_acoes: number } | null>(null);
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [atualizando, setAtualizando] = useState(false);

  const [usuario, setUsuario] = useState(lerUsuario());
  const [senha, setSenha] = useState('');
  const [soUm, setSoUm] = useState(false);
  const [registrando, setRegistrando] = useState(false);
  const [progresso, setProgresso] = useState('');
  const [erroReg, setErroReg] = useState('');
  const [criados, setCriados] = useState<number[]>([]);
  const [confirmando, setConfirmando] = useState(false);
  const [n2Pendente, setN2Pendente] = useState<Selecionado[] | null>(null);
  const [n2Chamado, setN2Chamado] = useState('');
  const [aviso, setAviso] = useState('');
  const [erroDesc, setErroDesc] = useState('');

  const { runWithAgent, agentSetupModal } = useLocalAgent(AGENT_VERSION_GLPI);

  const carregar = useCallback(async () => {
    setErro('');
    try {
      const p = await monitorApi.glpiPrevia(teamId, data);
      setPrevia(p);
      // marcados por padrão: os ajustados que podem ser registrados (saída em massa vem desmarcada)
      setSel(new Set(p.grupos.flatMap(g => g.casos.filter(c => c.selecionavel && c.marcado).map(c => chaveSel(g.verificacao, c.chave)))));
      setIncluirMon(p.monitoramento.faltam > 0);
      descEditada.current = false;
    } catch (e: any) {
      setErro(e?.response?.data?.error || e?.message || 'Erro ao carregar a prévia.');
    }
  }, [teamId, data]);

  useEffect(() => { carregar(); }, [carregar]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !registrando && !pagina) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, registrando, pagina]);

  const selecionados: Selecionado[] = useMemo(() => [...sel].map(k => {
    const [verificacao, chave] = k.split('\u0000');
    return { verificacao, chave };
  }), [sel]);

  // Descrição gerada pelo servidor (igual em todos os chamados); respeita edição manual
  const atualizarDescricao = useCallback(async (forcar = false) => {
    if (!previa) return;
    try {
      const r = await monitorApi.glpiDescricao(teamId, { data, selecionados, incluirMonitoramento: incluirMon, responsavel });
      setResumo(r);
      setErroDesc('');
      if (forcar || !descEditada.current) { setDescricao(r.texto); descEditada.current = false; }
    } catch (e: any) {
      setErroDesc(e?.response?.data?.error || e?.message || 'Não foi possível montar a descrição.');
    }
  }, [teamId, data, selecionados, incluirMon, responsavel, previa]);

  useEffect(() => {
    const t = window.setTimeout(() => atualizarDescricao(), 250);
    return () => window.clearTimeout(t);
  }, [atualizarDescricao]);

  // Agrupa por verificação (uma seção cada), com as lotações dentro
  const secoes = useMemo(() => {
    const rank = (c: CasoPrevia) => (c.n2 ? 3 : c.registrado ? 2 : c.resolvido_em ? 0 : 1);
    const porVerif = new Map<string, { verificacao: string; acao: string; modo: string; grupos: GrupoPrevia[] }>();
    for (const g of previa?.grupos || []) {
      if (!porVerif.has(g.verificacao)) porVerif.set(g.verificacao, { verificacao: g.verificacao, acao: g.acao, modo: g.modo, grupos: [] });
      porVerif.get(g.verificacao)!.grupos.push({ ...g, casos: [...g.casos].sort((a, b) => rank(a) - rank(b)) });
    }
    const nAjust = (g: GrupoPrevia) => g.casos.filter(c => c.resolvido_em && !c.registrado && !c.n2).length;
    const lista = [...porVerif.values()];
    lista.forEach(s => s.grupos.sort((a, b) => Number(nAjust(b) > 0) - Number(nAjust(a) > 0) || a.lotacao.localeCompare(b.lotacao)));
    return lista;
  }, [previa]);

  const selecionaveis = (s?: { grupos: GrupoPrevia[]; verificacao: string }) =>
    (s ? [s] : secoes).flatMap(x => x.grupos.flatMap(g => g.casos.filter(c => c.selecionavel).map(c => ({ g, c }))));

  const alternar = (k: string, marcar?: boolean) => setSel(prev => {
    const n = new Set(prev);
    const m = marcar ?? !n.has(k);
    if (m) n.add(k); else n.delete(k);
    return n;
  });
  const definir = (itens: { g: GrupoPrevia; c: CasoPrevia }[], criterio: (c: CasoPrevia) => boolean) => setSel(prev => {
    const n = new Set(prev);
    for (const { g, c } of itens) { const k = chaveSel(g.verificacao, c.chave); if (criterio(c)) n.add(k); else n.delete(k); }
    return n;
  });

  const gravarN2 = async (itens: Selecionado[], chamado: string, desfazer: boolean) => {
    setAviso('');
    try {
      await monitorApi.glpiN2(teamId, { itens, chamado, desfazer, por: responsavel });
      await carregar();
    } catch (e: any) {
      setAviso(e?.response?.data?.error || e?.message || 'Não foi possível marcar.');
    }
  };
  const marcarN2 = (itens: Selecionado[], desfazer = false) => {
    if (!itens.length) { setAviso('Selecione os casos primeiro.'); return; }
    if (desfazer) { gravarN2(itens, '', true); return; }
    setN2Chamado('');
    setN2Pendente(itens);
  };

  const atualizarCasos = async () => {
    setAtualizando(true);
    try { await onAtualizarCasos(); await carregar(); } finally { setAtualizando(false); }
  };

  const totalACriar = soUm ? Math.min(1, resumo?.total || 0) : resumo?.total || 0;
  const motivoBloqueio = !previa ? 'Carregando a prévia...'
    : previa.em_andamento ? `${previa.em_andamento.por} está registrando este dia agora.`
    : erroDesc ? 'Não foi possível montar a descrição (veja o erro acima).'
    : !resumo ? 'Montando a descrição...'
    : !resumo.total ? (previa.monitoramento.faltam > 0 && !incluirMon
      ? `Nada selecionado: marque "Registrar ${previa.monitoramento.faltam} chamado(s) de monitoramento" (no topo) ou escolha casos em Ações realizadas.`
      : 'Nada selecionado: escolha casos em Ações realizadas.')
    : '';

  const registrar = () => {
    setErroReg('');
    if (motivoBloqueio) { setErroReg(motivoBloqueio); return; }
    if (!usuario.trim() || !senha) { setErroReg('Informe seu usuário e senha do GLPI.'); return; }
    if (!descricao.trim()) { setErroReg('A descrição está vazia.'); return; }
    setConfirmando(true);
  };

  const executarRegistro = () => {
    setConfirmando(false);
    salvarUsuario(usuario.trim());
    runWithAgent(async () => {
      setRegistrando(true);
      setErroReg('');
      setCriados([]);
      let iniciado = false;
      let sessao: string | null = null;
      const feitos: number[] = [];
      try {
        setProgresso('Preparando...');
        const plano = await monitorApi.glpiIniciar(teamId, { data, selecionados, incluirMonitoramento: incluirMon, soUm, por: usuario.trim() });
        iniciado = true;
        setProgresso('Entrando no GLPI...');
        sessao = (await glpiAgent.glpiOpenSession({ url: plano.glpi.url, usuario: usuario.trim(), senha, perfil: plano.glpi.perfil, verificarSsl: plano.glpi.verificarSsl })).sessao;
        setSenha('');
        for (let i = 0; i < plano.fila.length; i++) {
          const item = plano.fila[i];
          setProgresso(`Criando chamado ${i + 1} de ${plano.fila.length}...`);
          const { chamado } = await glpiAgent.glpiCreateTicket({
            sessao, titulo: plano.glpi.titulo, descricao, campos: plano.glpi.campos, grupoAtribuido: plano.glpi.grupoAtribuido,
          });
          feitos.push(chamado);
          setCriados([...feitos]);
          // anota na hora; tenta de novo se a rede falhar, para não registrar em dobro depois
          let anotado = false;
          for (let t = 0; t < 3 && !anotado; t++) {
            try {
              await monitorApi.glpiAnotar(teamId, { data, tipo: item.tipo, chamado, grupo: item.grupo, por: usuario.trim() });
              anotado = true;
            } catch {
              await new Promise(r => setTimeout(r, 1500));
            }
          }
          if (!anotado) throw new Error(`O chamado #${chamado} foi criado no GLPI, mas não foi possível anotá-lo no gestor. Não registre de novo: avise o responsável pelo painel.`);
        }
        setProgresso(`${feitos.length} chamado(s) registrado(s).`);
      } catch (e: any) {
        const msg = e instanceof AgentOfflineError ? 'O agente foi fechado durante o registro. Abra o agente-glpi.exe e tente de novo (os chamados já criados não serão repetidos).'
          : e?.response?.data?.error || e?.message || 'Erro no registro.';
        setErroReg(msg);
        setProgresso(feitos.length ? `${feitos.length} chamado(s) registrado(s) antes do erro.` : '');
      } finally {
        if (sessao) await glpiAgent.glpiCloseSession(sessao);
        if (iniciado) { try { await monitorApi.glpiFinalizar(teamId, data); } catch { /* a reserva vence sozinha */ } }
        setRegistrando(false);
        await carregar();
      }
    });
  };

  const linkCh = (n: number) => (
    <a key={n} href={`${previa?.url_glpi}/front/ticket.form.php?id=${n}`} target="_blank" rel="noreferrer" style={{ color: '#2563eb', fontWeight: 600 }}>#{n}</a>
  );
  const juntar = (els: React.ReactNode[]) => els.flatMap((e, i) => (i ? [', ', e] : [e]));

  const m = previa?.monitoramento;
  const nSel = sel.size;
  const massasDe = (s: { grupos: GrupoPrevia[] }) => {
    const mapa = new Map<string, number>();
    s.grupos.flatMap(g => g.casos).forEach(c => c.massa && mapa.set(c.massa.em, c.massa.qtd));
    return [...mapa];
  };

  return (
    <>
    <div role={pagina ? undefined : 'dialog'} aria-modal={pagina ? undefined : true}
      style={pagina
        ? { minHeight: '100vh', background: '#f1f5f9', display: 'flex', justifyContent: 'center', padding: '24px 16px' }
        : { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', zIndex: 1000 }}
      onClick={() => !pagina && !registrando && onClose()}>
      <div onClick={e => e.stopPropagation()} style={pagina
        ? { background: 'white', borderRadius: '20px', width: '100%', maxWidth: '1100px', display: 'flex', flexDirection: 'column', boxShadow: '0 1px 3px rgba(0,0,0,0.06)', border: '1px solid #e2e8f0', alignSelf: 'flex-start' }
        : { background: 'white', borderRadius: '20px', width: '100%', maxWidth: '1000px', maxHeight: '94vh', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 50px rgba(0,0,0,0.25)' }}>
        <div style={{ padding: '18px 24px', borderBottom: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <h2 style={{ fontSize: '1.15rem', fontWeight: 700, color: '#0f172a', margin: 0, flex: 1, minWidth: '240px' }}>Registro do monitoramento no GLPI</h2>
          <input type="date" value={data} max={hojeBelem()} onChange={e => setData(e.target.value)} disabled={registrando} style={{ ...campo, width: '170px' }} />
          <button style={btn()} onClick={atualizarCasos} disabled={atualizando || registrando}
            title="Consulta agora peticionamentos, intimações e fora de fluxo para ver o que já foi ajustado (não envia nada ao Teams)">
            {atualizando ? <Loader2 size={15} className="mon-spin" /> : <RefreshCw size={15} />} {atualizando ? 'Consultando...' : 'Atualizar casos agora'}
          </button>
          <button onClick={onClose} disabled={registrando} title={pagina ? 'Fechar esta aba' : 'Fechar'} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: '4px', display: 'inline-flex', alignItems: 'center', gap: '4px', fontWeight: 600 }}>
            <X size={20} />{pagina && <span style={{ fontSize: '0.85rem' }}>Fechar aba</span>}
          </button>
        </div>

        <div style={{ padding: '16px 24px', overflow: pagina ? 'visible' : 'auto', flex: 1 }}>
          {erro && <div style={{ color: '#b91c1c', marginBottom: '12px' }}>{erro}</div>}
          {!previa && !erro && <div style={{ display: 'flex', gap: '8px', alignItems: 'center', color: '#64748b' }}><Loader2 size={18} className="mon-spin" /> Carregando...</div>}

          {previa && m && (
            <>
              {previa.em_andamento && !registrando && (
                <div style={{ ...secao, background: '#fffbeb', borderColor: '#fde68a', color: '#92400e', fontWeight: 600, fontSize: '0.875rem' }}>
                  <AlertTriangle size={15} style={{ verticalAlign: '-3px' }} /> {previa.em_andamento.por} está registrando os chamados deste dia (desde {hora(previa.em_andamento.desde)}). Aguarde terminar.
                </div>
              )}

              <div style={secao}>
                <h3 style={titulo3}>Chamados de monitoramento</h3>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.9rem', color: '#334155', flexWrap: 'wrap' }}>
                  <input type="checkbox" checked={incluirMon} disabled={m.faltam === 0} onChange={e => setIncluirMon(e.target.checked)} />
                  {m.faltam === 0
                    ? <><Pill tipo="reg">🔒 Registrado no GLPI</Pill> Os {m.total} chamados de monitoramento deste dia já foram registrados: {juntar(m.ja_registrados.map(linkCh))}</>
                    : <>Registrar {m.faltam} chamado(s) de monitoramento{m.ja_registrados.length > 0 && <> · <Pill tipo="reg">🔒 {m.ja_registrados.length} já registrado(s)</Pill> {juntar(m.ja_registrados.map(linkCh))}</>}</>}
                </label>
              </div>

              <div style={secao}>
                <h3 style={titulo3}>Ações realizadas (1 chamado por lotação)</h3>
                <p style={{ fontSize: '0.82rem', color: '#64748b', margin: '0 0 10px', lineHeight: 1.5 }}>
                  Os casos que <b>saíram do monitoramento</b> já vêm marcados. Fora de fluxo só pode ser registrado depois que sair do monitoramento.
                  Quando muitos casos saem <b>de uma vez</b> (reprocessamento por problema de integração), eles vêm <b>desmarcados</b>: registre só o que você
                  tratou individualmente e marque o restante como <b>ajustado pelo N2 / integração</b> (não vira chamado, só aparece na descrição).
                </p>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '10px' }}>
                  <button style={btn(false, true)} onClick={() => definir(selecionaveis(), c => !!c.resolvido_em)}>Marcar todos os ajustados</button>
                  <button style={btn(false, true)} onClick={() => setSel(new Set())}>Desmarcar tudo</button>
                  <button style={{ ...btn(false, true), borderColor: '#c4b5fd', color: '#5b21b6' }} disabled={!nSel} onClick={() => marcarN2(selecionados)}
                    title="Os casos marcados saem da lista de registro e aparecem separados como ajustados pelo N2 / problema de integração">
                    Marcar selecionados como N2 / integração
                  </button>
                  <span style={{ fontSize: '0.8rem', color: '#64748b' }}>{nSel ? `${nSel} caso(s) selecionado(s)` : 'Nenhum caso selecionado'}</span>
                </div>
                {aviso && <div style={{ marginBottom: '10px', color: '#b91c1c', fontWeight: 600, fontSize: '0.85rem' }}>{aviso}</div>}
                {n2Pendente && (
                  <div style={{ marginBottom: '12px', padding: '12px 14px', borderRadius: '10px', background: '#f5f3ff', border: '1px solid #ddd6fe' }}>
                    <div style={{ fontWeight: 700, color: '#4c1d95', marginBottom: '4px' }}>Marcar {n2Pendente.length} caso(s) como ajustados pelo N2 / problema de integração?</div>
                    <div style={{ fontSize: '0.82rem', color: '#5b21b6', marginBottom: '8px' }}>Eles NÃO viram chamado individual: aparecem separados e numa linha da descrição.</div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                      <input style={{ ...campo, maxWidth: '260px' }} placeholder="Nº do chamado interno (opcional)" value={n2Chamado} onChange={e => setN2Chamado(e.target.value)} />
                      <button style={btn(true, true)} onClick={() => { const itens = n2Pendente; setN2Pendente(null); gravarN2(itens, n2Chamado, false); }}>Confirmar</button>
                      <button style={btn(false, true)} onClick={() => setN2Pendente(null)}>Cancelar</button>
                    </div>
                  </div>
                )}

                {secoes.length === 0 && <div style={{ color: '#64748b', fontSize: '0.875rem' }}>Nenhum caso pendente de registro. Os casos aparecem aqui depois que o monitoramento automático os encontra.</div>}

                {secoes.map(s => {
                  const casos = s.grupos.flatMap(g => g.casos);
                  const reg = casos.filter(c => c.registrado).length;
                  const n2 = casos.filter(c => c.n2).length;
                  const ok = casos.filter(c => c.resolvido_em && !c.registrado && !c.n2).length;
                  const pend = casos.length - ok - reg - n2;
                  const massas = massasDe(s);
                  const aberto = abertos.has(s.verificacao);
                  return (
                    <div key={s.verificacao} style={{ border: '1px solid #e2e8f0', borderRadius: '10px', marginBottom: '8px' }}>
                      <button onClick={() => setAbertos(prev => { const n = new Set(prev); if (n.has(s.verificacao)) n.delete(s.verificacao); else n.add(s.verificacao); return n; })}
                        style={{ width: '100%', textAlign: 'left', background: '#f8fafc', border: 'none', borderRadius: '10px', padding: '10px 12px', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <ChevronRight size={16} style={{ transform: aberto ? 'rotate(90deg)' : 'none', transition: 'transform .15s' }} />
                          <strong style={{ color: '#0f172a', fontSize: '0.9rem' }}>{s.verificacao}</strong>
                          {massas.length > 0 && <Pill tipo="warn">⚠️ saída em massa</Pill>}
                          {ok > 0 && <Pill tipo="ok">{ok} ajustado{ok > 1 ? 's' : ''}</Pill>}
                          {pend > 0 && <Pill tipo="idle">{pend} no monitoramento</Pill>}
                          {n2 > 0 && <Pill tipo="n2">{n2} N2 / integração</Pill>}
                          {reg > 0 && <Pill tipo="reg">🔒 {reg} registrado{reg > 1 ? 's' : ''}</Pill>}
                          <Pill tipo="idle">{s.grupos.length} lotaç{s.grupos.length > 1 ? 'ões' : 'ão'}</Pill>
                        </span>
                        <span style={{ fontSize: '0.78rem', color: '#64748b', paddingLeft: '24px' }}>
                          {s.modo === 'controle'
                            ? <><Pill tipo="reg">Somente controle</Pill> Não abre chamado próprio: já está incluído nos chamados de monitoramento. A quantidade vai na descrição.</>
                            : <>Ação registrada no GLPI: {s.acao}{s.modo === 'ao_sumir' ? ' · só entra quando sair do monitoramento' : ''}</>}
                        </span>
                      </button>

                      {aberto && (
                        <div style={{ padding: '10px 12px' }}>
                          {massas.map(([em, qtd]) => (
                            <div key={em} style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '8px 10px', fontSize: '0.8rem', color: '#78350f', marginBottom: '8px' }}>
                              ⚠️ <b>{qtd} casos saíram juntos</b> às {hora(em)}: parece <b>reprocessamento em massa</b> (problema de integração / N2). Eles vieram <b>desmarcados</b>.
                              <div style={{ display: 'flex', gap: '6px', marginTop: '6px', flexWrap: 'wrap' }}>
                                <button style={btn(false, true)} onClick={() => marcarN2(selecionaveis().filter(x => x.c.massa?.em === em).map(x => ({ verificacao: x.g.verificacao, chave: x.c.chave })))}>Marcar esses como N2 / integração</button>
                                <button style={btn(false, true)} onClick={() => definir(selecionaveis().filter(x => x.c.massa?.em === em), () => true)}>Selecionar esses para registrar</button>
                              </div>
                            </div>
                          ))}
                          {s.modo !== 'controle' && (ok > 0 || pend > 0) && (
                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
                              {s.modo === 'manual' && pend > 0 && <button style={btn(false, true)} onClick={() => definir(selecionaveis(s), () => true)}>Marcar todos desta seção</button>}
                              <button style={btn(false, true)} onClick={() => definir(selecionaveis(s), c => !!c.resolvido_em && !c.massa)}>Só os ajustados</button>
                              <button style={btn(false, true)} onClick={() => definir(selecionaveis(s), () => false)}>Desmarcar todos desta seção</button>
                            </div>
                          )}
                          {s.grupos.map(g => {
                            const regs = [...new Set(g.casos.filter(c => c.registrado).map(c => c.registrado!.chamado))];
                            return (
                              <div key={g.lotacao} style={{ borderTop: '1px solid #f1f5f9', padding: '8px 0' }}>
                                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', fontWeight: 700, fontSize: '0.85rem', color: '#1e293b', marginBottom: '4px' }}>
                                  {g.lotacao} {regs.length > 0 && <Pill tipo="reg">🔒 Registrado {regs.map(n => '#' + n).join(', ')}</Pill>}
                                </div>
                                {g.casos.map(c => <LinhaCaso key={c.chave} g={g} c={c} sel={sel} alternar={alternar} linkCh={linkCh} onDesfazerN2={() => marcarN2([{ verificacao: g.verificacao, chave: c.chave }], true)} />)}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div style={secao}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                  <h3 style={{ ...titulo3, margin: 0 }}>Descrição (vai igual em todos os chamados)</h3>
                  <button style={btn(false, true)} onClick={() => atualizarDescricao(true)}>Gerar de novo</button>
                </div>
                <textarea value={descricao} onChange={e => { setDescricao(e.target.value); descEditada.current = true; }}
                  style={{ ...campo, minHeight: '220px', fontFamily: 'Consolas, monospace', fontSize: '0.8rem' }} />
                {erroDesc && <div style={{ marginTop: '8px', color: '#b91c1c', fontWeight: 600, fontSize: '0.85rem' }}>{erroDesc}</div>}
                <div style={{ marginTop: '8px', fontWeight: 700, color: resumo?.total ? '#0f172a' : '#64748b', fontSize: '0.9rem' }}>
                  {resumo?.total ? `Serão criados ${resumo.total} chamado(s): ${resumo.n_monitoramento} de monitoramento + ${resumo.n_acoes} de ações (por lotação).` : 'Nada selecionado para registrar.'}
                </div>
              </div>

              <div style={secao}>
                <h3 style={titulo3}>Seu acesso ao GLPI</h3>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
                  <div><label style={{ fontSize: '0.8rem', fontWeight: 700, color: '#475569' }}>Usuário do GLPI</label>
                    <input style={campo} value={usuario} onChange={e => setUsuario(e.target.value)} autoComplete="username" disabled={registrando} /></div>
                  <div><label style={{ fontSize: '0.8rem', fontWeight: 700, color: '#475569' }}>Senha do GLPI</label>
                    <input style={campo} type="password" value={senha} onChange={e => setSenha(e.target.value)} autoComplete="current-password" disabled={registrando} /></div>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '10px', fontSize: '0.875rem', color: '#334155' }}>
                  <input type="checkbox" checked={soUm} onChange={e => setSoUm(e.target.checked)} disabled={registrando} /> Teste: registrar só 1 chamado
                </label>
                <p style={{ fontSize: '0.78rem', color: '#64748b', margin: '6px 0 0' }}>
                  A senha é usada só para entrar no GLPI pelo agente deste computador e não fica guardada. Os chamados saem no seu nome.
                </p>
                <div style={{ marginTop: '12px', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                  <button style={{ ...btn(true), opacity: registrando || motivoBloqueio ? 0.6 : 1, cursor: registrando ? 'wait' : motivoBloqueio ? 'not-allowed' : 'pointer' }}
                    onClick={registrar} disabled={registrando} title={motivoBloqueio || undefined}>
                    {registrando ? <Loader2 size={16} className="mon-spin" /> : <Send size={16} />} Registrar no GLPI
                  </button>
                  {progresso && <span style={{ fontSize: '0.875rem', color: '#334155', fontWeight: 600 }}>{progresso}</span>}
                  {!progresso && motivoBloqueio && <span style={{ fontSize: '0.85rem', color: '#64748b' }}>{motivoBloqueio}</span>}
                </div>
                {confirmando && (
                  <div style={{ marginTop: '12px', padding: '14px 16px', borderRadius: '10px', background: soUm ? '#fffbeb' : '#eff6ff', border: `1px solid ${soUm ? '#fde68a' : '#bfdbfe'}` }}>
                    <div style={{ fontWeight: 700, color: '#0f172a', marginBottom: '6px' }}>
                      {soUm ? 'TESTE: será criado só 1 chamado real no GLPI.' : `Serão criados ${totalACriar} chamado(s) no GLPI.`}
                    </div>
                    <div style={{ fontSize: '0.85rem', color: '#475569', marginBottom: '10px' }}>Os chamados serão abertos no nome de <b>{usuario.trim()}</b>. Confirma?</div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button style={btn(true)} onClick={executarRegistro}><Send size={15} /> Confirmar e registrar</button>
                      <button style={btn()} onClick={() => setConfirmando(false)}>Cancelar</button>
                    </div>
                  </div>
                )}
                {criados.length > 0 && <div style={{ marginTop: '8px', fontSize: '0.875rem' }}>Criados: {juntar(criados.map(linkCh))}</div>}
                {erroReg && <div style={{ marginTop: '8px', color: '#b91c1c', fontWeight: 600, fontSize: '0.875rem' }}>{erroReg}</div>}
              </div>

              {previa.acoes_registradas.length > 0 && (
                <div style={secao}>
                  <h3 style={titulo3}>Já registrados neste dia</h3>
                  {previa.acoes_registradas.map(a => (
                    <div key={a.chamado} style={{ fontSize: '0.82rem', color: '#475569', padding: '2px 0' }}>
                      {linkCh(a.chamado)} · {a.verificacao} · {a.lotacao} ({a.processos.length}) {a.por ? `· por ${a.por}` : ''} <ExternalLink size={11} />
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
    {agentSetupModal}
    </>
  );
}

function LinhaCaso({ g, c, sel, alternar, linkCh, onDesfazerN2 }: {
  g: GrupoPrevia; c: CasoPrevia; sel: Set<string>; alternar: (k: string, m?: boolean) => void;
  linkCh: (n: number) => React.ReactNode; onDesfazerN2: () => void;
}) {
  const estilo: React.CSSProperties = { display: 'flex', gap: '8px', alignItems: 'flex-start', padding: '4px 0 4px 6px', fontSize: '0.82rem', color: '#334155', lineHeight: 1.45 };
  const proc = <span style={{ fontFamily: 'Consolas, monospace', fontWeight: 600, color: '#0f172a' }}>{c.processo || c.chave}</span>;
  const q = (t: React.ReactNode) => <span style={{ color: '#64748b' }}>{t}</span>;
  if (c.n2) {
    return (
      <div style={estilo}>
        <span style={{ width: '16px', textAlign: 'center' }}>↺</span>
        <span>{proc} <Pill tipo="n2">Ajustado pelo N2 / integração</Pill>{' '}
          {q(<>marcado{c.n2.por ? ` por ${c.n2.por}` : ''} às {hora(c.n2.em)}{c.n2.chamado ? ` · chamado interno ${c.n2.chamado}` : ''} · não vira chamado</>)}{' '}
          <button style={btn(false, true)} onClick={onDesfazerN2}>Desfazer</button></span>
      </div>
    );
  }
  if (c.controle) {
    return (
      <div style={estilo}>
        <span style={{ width: '16px', textAlign: 'center' }}>•</span>
        <span>{proc} {c.resolvido_em ? <><Pill tipo="ok">✓ Ajustado</Pill> {q(`saiu do monitoramento às ${hora(c.resolvido_em)}`)}</> : <><Pill tipo="idle">No monitoramento</Pill> {q('ainda travado')}</>}</span>
      </div>
    );
  }
  if (c.registrado) {
    return (
      <label style={{ ...estilo, opacity: 0.85 }} title="Já registrado no GLPI: não pode ser marcado nem desmarcado">
        <input type="checkbox" checked disabled />
        <span>{proc} <Pill tipo="reg">🔒 Registrado no GLPI</Pill> {q(<>chamado {linkCh(c.registrado.chamado)} às {hora(c.registrado.em)}{c.registrado.por ? ` por ${c.registrado.por}` : ''}</>)}</span>
      </label>
    );
  }
  const k = chaveSel(g.verificacao, c.chave);
  return (
    <label style={{ ...estilo, cursor: c.selecionavel ? 'pointer' : 'not-allowed', background: c.resolvido_em ? '#f0fdf4' : 'transparent', borderRadius: '6px' }}>
      <input type="checkbox" checked={sel.has(k)} disabled={!c.selecionavel} onChange={e => alternar(k, e.target.checked)} />
      <span>{proc}{' '}
        {c.resolvido_em
          ? <><Pill tipo="ok">✓ Ajustado</Pill>{c.massa && <> <Pill tipo="warn">saída em massa</Pill></>} {q(`saiu do monitoramento às ${hora(c.resolvido_em)}`)}</>
          : <><Pill tipo="idle">No monitoramento</Pill> {q(g.modo === 'ao_sumir' ? 'só pode ser registrado quando sair' : 'marque se você já tratou')}</>}
      </span>
    </label>
  );
}
