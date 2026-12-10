import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, CloudUpload, Loader2, RefreshCw, X, Eye } from 'lucide-react';
import { PainelMensal } from './PainelMensal';
import { EvolucaoSigpa } from './EvolucaoSigpa';
import { SigpaLoginModal } from '../Upload/SigpaLoginModal';
import { PublicarEvolucaoSigpa } from './PublicarEvolucaoSigpa';
import type { EstadoPainel } from './PublicarEvolucaoSigpa';
import { useLocalAgent } from '../../hooks/useLocalAgent';
import { glpiAgent, sigpaCredentials, SigpaAuthError, AgentOfflineError, AGENT_VERSION_PAINEL } from '../../services/glpiAgent';
import type { SigpaCredentials } from '../../services/glpiAgent';
import {
  indicadoresService, PAINEIS_SIGPA, ANALISTAS_TITULARES, EXCLUIR_REQUERENTES,
} from '../../services/indicadoresService';
import type { MesPublicado, SnapshotMes, SnapshotEvolucao, PainelSigpa } from '../../services/indicadoresService';
import './indicadores.css';

// Painel de indicadores igual ao público (indicadores-mppa.vercel.app).
// Mostra o que está publicado; o time pode buscar uma prévia (GLPI + SIGPA, via agente local)
// e publicá-la, o que atualiza também o painel público.

const NOMES_MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const rotuloMes = (chave: string) => {
  const [ano, mes] = chave.split('-').map(Number);
  return `${NOMES_MESES[mes - 1]} de ${ano}`;
};
const mesAnterior = () => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const erroMsg = (err: any, padrao: string) => err?.response?.data?.error || err?.message || padrao;

interface Props {
  podeEditar: boolean;
  isExporting?: boolean;
}

export function IndicadoresPainel({ podeEditar, isExporting }: Props) {
  const [view, setView] = useState<'mensal' | 'evolucao'>('mensal');
  const [meses, setMeses] = useState<MesPublicado[]>([]);
  const [mesSelecionado, setMesSelecionado] = useState<string | null>(null);
  const [publicado, setPublicado] = useState<SnapshotMes | null>(null);
  const [previa, setPrevia] = useState<{ chave: string; snapshot: SnapshotMes } | null>(null);
  const [evolucao, setEvolucao] = useState<Partial<Record<PainelSigpa, SnapshotEvolucao>>>({});
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  const [mesParaBuscar, setMesParaBuscar] = useState(mesAnterior());
  const [ocupado, setOcupado] = useState<string | null>(null); // texto do que está em andamento
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);

  const { runWithAgent, agentSetupModal } = useLocalAgent(AGENT_VERSION_PAINEL);
  const [sigpaLogin, setSigpaLogin] = useState<{ error?: string } | null>(null);
  const aposLogin = useRef<((c: SigpaCredentials) => void) | null>(null);

  // Índice de meses publicados + evolução total
  const carregarIndice = useCallback(async (selecionar?: string) => {
    const lista = await indicadoresService.listarMeses();
    setMeses(lista);
    setMesSelecionado(atual => selecionar || atual || lista[0]?.chave || null);
    if (lista.length === 0) setCarregando(false);
  }, []);

  useEffect(() => {
    carregarIndice();
    indicadoresService.carregarEvolucao().then(setEvolucao);
  }, [carregarIndice]);

  // Snapshot publicado do mês selecionado
  useEffect(() => {
    if (!mesSelecionado || !meses.some(m => m.chave === mesSelecionado)) {
      setPublicado(null);
      return;
    }
    let ativo = true;
    setCarregando(true);
    setErro(null);
    indicadoresService.carregarMes(mesSelecionado)
      .then(s => ativo && setPublicado(s))
      .catch(() => ativo && setErro('Não foi possível carregar os dados publicados deste mês.'))
      .finally(() => ativo && setCarregando(false));
    return () => { ativo = false; };
  }, [mesSelecionado, meses]);

  const exibindoPrevia = !!previa && previa.chave === mesSelecionado;
  const snapshot = exibindoPrevia ? previa!.snapshot : publicado;

  const opcoesMeses = useMemo(() => {
    const chaves = new Set(meses.map(m => m.chave));
    if (previa) chaves.add(previa.chave);
    return [...chaves].sort((a, b) => b.localeCompare(a)).map(chave => ({
      chave,
      rotulo: rotuloMes(chave) + (previa?.chave === chave ? ' (prévia)' : ''),
    }));
  }, [meses, previa]);

  // Executa uma ação que precisa do SIGPA: pede usuário/senha se ainda não houver
  const comSigpa = (acao: (c: SigpaCredentials) => Promise<void>) => runWithAgent(() => {
    const executar = async (c: SigpaCredentials) => {
      try {
        await acao(c);
        sigpaCredentials.save(c);
      } catch (err) {
        if (err instanceof SigpaAuthError) {
          sigpaCredentials.clear();
          aposLogin.current = executar;
          setSigpaLogin({ error: err.message });
        } else {
          throw err;
        }
      }
    };
    const salvas = sigpaCredentials.get();
    if (salvas) {
      executar(salvas).catch(() => {});
    } else {
      aposLogin.current = executar;
      setSigpaLogin({});
    }
  });

  const tratarErro = (err: any, padrao: string) => {
    if (err instanceof AgentOfflineError) setAviso({ tipo: 'erro', texto: 'O agente foi fechado durante a consulta. Abra o agente-glpi.exe e tente de novo.' });
    else setAviso({ tipo: 'erro', texto: erroMsg(err, padrao) });
  };

  // Busca a prévia do mês (GLPI + SIGPA) pelo agente local
  const buscarPrevia = () => {
    if (!/^\d{4}-\d{2}$/.test(mesParaBuscar)) return;
    setAviso(null);
    comSigpa(async (cred) => {
      setOcupado(`Buscando ${rotuloMes(mesParaBuscar)} no GLPI e no SIGPA...`);
      try {
        const { periodo, dados } = await glpiAgent.fetchMonthlyPanel(mesParaBuscar, cred, {
          analistas: ANALISTAS_TITULARES,
          excluirRequerentes: EXCLUIR_REQUERENTES,
        });
        setPrevia({ chave: mesParaBuscar, snapshot: { periodo, dados, publicadoEm: new Date().toISOString() } });
        setMesSelecionado(mesParaBuscar);
        setView('mensal');
      } catch (err) {
        if (err instanceof SigpaAuthError) throw err;
        tratarErro(err, 'Erro ao buscar os indicadores.');
      } finally {
        setOcupado(null);
      }
    });
  };

  const publicarPrevia = async () => {
    if (!previa) return;
    if (!confirm(`Publicar os indicadores de ${rotuloMes(previa.chave)}? O painel público será atualizado.`)) return;
    setOcupado('Publicando no painel público...');
    setAviso(null);
    try {
      await indicadoresService.publicarMes(previa.snapshot.periodo, previa.snapshot.dados);
      const chave = previa.chave;
      setPrevia(null);
      await carregarIndice(chave);
      setAviso({ tipo: 'ok', texto: `Indicadores de ${rotuloMes(chave)} publicados. O painel público já mostra os dados novos (pode levar até 1 minuto).` });
    } catch (err) {
      tratarErro(err, 'Erro ao publicar no painel público.');
    } finally {
      setOcupado(null);
    }
  };

  // Evolução total: um painel por vez (consultas longas no SIGPA), publicando cada um ao terminar
  const [statusEvolucao, setStatusEvolucao] = useState<Partial<Record<PainelSigpa, EstadoPainel>>>({});
  const [executandoEvolucao, setExecutandoEvolucao] = useState(false);
  const marcar = (painel: PainelSigpa, s: EstadoPainel) => setStatusEvolucao(prev => ({ ...prev, [painel]: s }));

  const atualizarEvolucao = (paineis: PainelSigpa[]) => comSigpa(async (cred) => {
    setExecutandoEvolucao(true);
    paineis.forEach(p => marcar(p, { estado: 'fila' }));
    try {
      for (const painel of paineis) {
        marcar(painel, { estado: 'executando' });
        const inicio = Date.now();
        try {
          const dados = await glpiAgent.fetchSigpaEvolution(painel, cred);
          const { publicadoEm } = await indicadoresService.publicarEvolucao(dados);
          setEvolucao(prev => ({ ...prev, [painel]: { ...dados, publicadoEm } }));
          marcar(painel, { estado: 'ok', duracao: (Date.now() - inicio) / 1000 });
        } catch (err: any) {
          if (err instanceof SigpaAuthError) {
            paineis.forEach(p => marcar(p, {}));
            throw err; // pede usuário e senha de novo
          }
          marcar(painel, { estado: 'erro', erro: erroMsg(err, 'Erro na consulta') });
          tratarErro(err, 'Erro ao atualizar a evolução total.');
          if (err instanceof AgentOfflineError) {
            paineis.forEach(p => setStatusEvolucao(prev => (prev[p]?.estado === 'fila' ? { ...prev, [p]: {} } : prev)));
            break;
          }
        }
      }
    } finally {
      setExecutandoEvolucao(false);
    }
  });

  const cartaoEvolucao = podeEditar && !isExporting ? (
    <PublicarEvolucaoSigpa
      publicadoEm={Object.fromEntries(PAINEIS_SIGPA.map(p => [p, evolucao[p]?.publicadoEm]).filter(([, d]) => d))}
      status={statusEvolucao}
      executando={executandoEvolucao}
      onAtualizar={(paineis) => { setAviso(null); atualizarEvolucao(paineis); }}
    />
  ) : null;

  const barraAcoes = podeEditar && !isExporting ? (
    <div className="glass-panel ind-acoes">
      {view === 'mensal' && (
        <>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600, color: 'var(--text-secondary)' }}>
            Mês:
            <input
              type="month"
              value={mesParaBuscar}
              max={new Date().toISOString().slice(0, 7)}
              onChange={e => setMesParaBuscar(e.target.value)}
              style={{ padding: '8px 10px', borderRadius: '10px', border: '1px solid var(--border-color)', fontFamily: 'inherit', fontWeight: 600 }}
            />
          </label>
          <button type="button" className="ind-btn" onClick={buscarPrevia} disabled={!!ocupado}>
            <RefreshCw size={16} /> Buscar dados (GLPI + SIGPA)
          </button>
          {previa && (
            <>
              <button type="button" className="ind-btn primario" onClick={publicarPrevia} disabled={!!ocupado}>
                <CloudUpload size={16} /> Publicar {rotuloMes(previa.chave)}
              </button>
              <button type="button" className="ind-btn" onClick={() => setPrevia(null)} disabled={!!ocupado} title="Descartar a prévia">
                <X size={16} /> Descartar prévia
              </button>
            </>
          )}
        </>
      )}
      {ocupado && (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', color: 'var(--text-secondary)', fontWeight: 600 }}>
          <Loader2 size={16} className="ind-spin" /> {ocupado}
        </span>
      )}
      {exibindoPrevia && !ocupado && view === 'mensal' && (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: '#b45309', fontWeight: 700, marginLeft: 'auto' }}>
          <Eye size={16} /> Prévia: ainda não publicada
        </span>
      )}
      {aviso && (
        <div style={{ flexBasis: '100%', padding: '10px 14px', borderRadius: '10px', fontWeight: 600, fontSize: '0.9rem', background: aviso.tipo === 'ok' ? '#f0fdf4' : '#fef2f2', color: aviso.tipo === 'ok' ? '#166534' : '#b91c1c', border: `1px solid ${aviso.tipo === 'ok' ? '#bbf7d0' : '#fecaca'}` }}>
          {aviso.texto}
        </div>
      )}
    </div>
  ) : null;

  const modais = (
    <>
      {agentSetupModal}
      {sigpaLogin && (
        <SigpaLoginModal
          error={sigpaLogin.error}
          onClose={() => { setSigpaLogin(null); aposLogin.current = null; }}
          onSubmit={(c) => {
            setSigpaLogin(null);
            const acao = aposLogin.current;
            aposLogin.current = null;
            acao?.(c);
          }}
        />
      )}
    </>
  );

  if (view === 'evolucao') {
    return (
      <div className="ind-painel">
        <EvolucaoSigpa paineis={evolucao} onVoltar={() => setView('mensal')} acoes={aviso ? barraAcoes : null} />
        {cartaoEvolucao}
        {modais}
      </div>
    );
  }

  return (
    <div className="ind-painel">
      {snapshot ? (
        <>
          {barraAcoes}
          <PainelMensal
            snapshot={snapshot}
            opcoesMeses={opcoesMeses}
            mesSelecionado={mesSelecionado || ''}
            onMudarMes={setMesSelecionado}
            onVerEvolucao={() => setView('evolucao')}
            rotuloAtualizacao={exibindoPrevia ? 'Prévia (não publicada)' : undefined}
          />
          {cartaoEvolucao}
        </>
      ) : (
        <>
          {barraAcoes}
          <div style={{ padding: '64px 0', textAlign: 'center', color: erro ? 'var(--accent-danger)' : 'var(--text-secondary)' }}>
            {carregando ? (
              <>
                <Activity size={48} style={{ marginBottom: '16px' }} />
                <h2>Carregando indicadores...</h2>
              </>
            ) : (
              <h2 style={{ fontSize: '1.2rem' }}>{erro || 'Nenhum mês publicado ainda. Use "Buscar dados" para gerar o primeiro.'}</h2>
            )}
          </div>
          {!carregando && cartaoEvolucao}
        </>
      )}
      {modais}
    </div>
  );
}
