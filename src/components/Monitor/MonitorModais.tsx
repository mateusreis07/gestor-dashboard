import React, { useEffect, useMemo, useState } from 'react';
import { X, Download, Loader2, Save } from 'lucide-react';
import { monitorApi } from '../../services/monitorService';
import type { Verificacao, Horario } from '../../services/monitorService';

// Janelas da aba Monitoramento: casos de uma verificação, configuração da verificação e horário.

const fundo: React.CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', zIndex: 1000 };
const caixa = (max: string): React.CSSProperties => ({ background: 'white', borderRadius: '20px', width: '100%', maxWidth: max, maxHeight: '92vh', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 50px rgba(0,0,0,0.25)' });
const botao = (primario = false): React.CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px', borderRadius: '10px', fontWeight: 600, cursor: 'pointer', fontSize: '0.875rem',
  border: primario ? 'none' : '1px solid #cbd5e1', background: primario ? '#2563eb' : 'white', color: primario ? 'white' : '#334155',
});
const campo: React.CSSProperties = { width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.9rem', boxSizing: 'border-box', fontFamily: 'inherit' };
const rotulo: React.CSSProperties = { display: 'block', fontSize: '0.8rem', fontWeight: 700, color: '#475569', margin: '12px 0 4px' };

function Janela({ titulo, subtitulo, max, onClose, rodape, children }: {
  titulo: string; subtitulo?: string; max: string; onClose: () => void; rodape?: React.ReactNode; children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" onClick={onClose} style={fundo}>
      <div onClick={e => e.stopPropagation()} style={caixa(max)}>
        <div style={{ padding: '20px 24px 12px', display: 'flex', alignItems: 'flex-start', gap: '12px', borderBottom: '1px solid #f1f5f9' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 style={{ fontSize: '1.15rem', fontWeight: 700, color: '#0f172a', margin: 0 }}>{titulo}</h2>
            {subtitulo && <p style={{ fontSize: '0.85rem', color: '#64748b', margin: '4px 0 0' }}>{subtitulo}</p>}
          </div>
          <button onClick={onClose} title="Fechar" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: '4px' }}><X size={20} /></button>
        </div>
        <div style={{ padding: '16px 24px', overflow: 'auto', flex: 1 }}>{children}</div>
        {rodape && <div style={{ padding: '12px 24px 18px', borderTop: '1px solid #f1f5f9', display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>{rodape}</div>}
      </div>
    </div>
  );
}

const csv = (colunas: string[], linhas: Record<string, any>[]) => {
  const esc = (v: any) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [colunas.join(';'), ...linhas.map(l => colunas.map(c => esc(l[c])).join(';'))].join('\r\n');
};

export function CasosModal({ teamId, verificacao, onClose }: { teamId: string; verificacao: string; onClose: () => void }) {
  const [dados, setDados] = useState<{ colunas: string[]; linhas: Record<string, any>[]; quantidade: number | null; executadoEm: string | null } | null>(null);
  const [erro, setErro] = useState('');
  const [filtro, setFiltro] = useState('');

  useEffect(() => {
    monitorApi.casos(teamId, verificacao).then(setDados).catch(e => setErro(e?.response?.data?.error || e.message));
  }, [teamId, verificacao]);

  const filtradas = useMemo(() => {
    if (!dados) return [];
    const f = filtro.trim().toLowerCase();
    if (!f) return dados.linhas;
    return dados.linhas.filter(l => Object.values(l).some(v => String(v ?? '').toLowerCase().includes(f)));
  }, [dados, filtro]);

  const baixar = () => {
    if (!dados) return;
    const blob = new Blob([csv(dados.colunas, filtradas)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${verificacao.replace(/[^\w\- ]+/g, '').slice(0, 60)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const cortado = dados && dados.quantidade !== null && dados.quantidade > dados.linhas.length;
  return (
    <Janela
      titulo={verificacao}
      subtitulo={dados?.executadoEm ? `Resultado de ${new Date(dados.executadoEm).toLocaleString('pt-BR')} · ${dados.quantidade ?? 0} caso(s)` : undefined}
      max="1200px" onClose={onClose}
      rodape={<>
        <button style={botao()} onClick={baixar} disabled={!dados?.linhas.length}><Download size={16} /> Baixar CSV</button>
        <button style={botao(true)} onClick={onClose}>Fechar</button>
      </>}
    >
      {erro && <div style={{ color: '#b91c1c' }}>{erro}</div>}
      {!dados && !erro && <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#64748b' }}><Loader2 size={18} className="mon-spin" /> Carregando...</div>}
      {dados && (
        <>
          <div style={{ display: 'flex', gap: '12px', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap' }}>
            <input placeholder="Filtrar..." value={filtro} onChange={e => setFiltro(e.target.value)} style={{ ...campo, maxWidth: '320px' }} />
            <span style={{ fontSize: '0.85rem', color: '#64748b' }}>
              {filtradas.length} linha(s){cortado ? ` · mostrando as primeiras ${dados.linhas.length} de ${dados.quantidade}` : ''}
            </span>
          </div>
          {dados.linhas.length === 0 ? (
            <div style={{ color: '#64748b' }}>Nenhum caso no último resultado.</div>
          ) : (
            <div style={{ overflow: 'auto', border: '1px solid #e2e8f0', borderRadius: '10px', maxHeight: '60vh' }}>
              <table style={{ borderCollapse: 'collapse', fontSize: '0.8rem', width: '100%' }}>
                <thead>
                  <tr>{dados.colunas.map(c => <th key={c} style={{ position: 'sticky', top: 0, background: '#f8fafc', textAlign: 'left', padding: '8px 10px', borderBottom: '1px solid #e2e8f0', whiteSpace: 'nowrap', color: '#334155' }}>{c}</th>)}</tr>
                </thead>
                <tbody>
                  {filtradas.map((l, i) => (
                    <tr key={i} style={{ background: i % 2 ? '#fcfdfe' : 'white' }}>
                      {dados.colunas.map(c => <td key={c} title={String(l[c] ?? '')} style={{ padding: '6px 10px', borderBottom: '1px solid #f1f5f9', maxWidth: '360px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#0f172a' }}>{l[c] === null || l[c] === undefined ? '—' : String(l[c])}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Janela>
  );
}

export function VerificacaoModal({ teamId, verificacao, podeEditar, onClose, onSalvo }: {
  teamId: string; verificacao: Verificacao; podeEditar: boolean; onClose: () => void; onSalvo: () => void;
}) {
  const [f, setF] = useState({
    limite: verificacao.limite, tipoLimite: verificacao.tipoLimite, ativa: verificacao.ativa,
    descricao: verificacao.descricao, acao: verificacao.acao, sql: verificacao.sql,
  });
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  const salvar = async () => {
    setSalvando(true);
    setErro('');
    try {
      await monitorApi.atualizarVerificacao(teamId, verificacao.id, f);
      onSalvo();
      onClose();
    } catch (e: any) {
      setErro(e?.response?.data?.error || e.message);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Janela
      titulo={verificacao.nome}
      subtitulo={podeEditar ? 'Configuração da verificação' : 'Consulta usada nesta verificação'}
      max="900px" onClose={onClose}
      rodape={podeEditar ? <>
        <button style={botao()} onClick={onClose}>Cancelar</button>
        <button style={botao(true)} onClick={salvar} disabled={salvando}>{salvando ? <Loader2 size={16} className="mon-spin" /> : <Save size={16} />} Salvar</button>
      </> : <button style={botao(true)} onClick={onClose}>Fechar</button>}
    >
      {podeEditar && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
            <div>
              <label style={rotulo}>Tipo de limite</label>
              <select style={campo} value={f.tipoLimite} onChange={e => setF({ ...f, tipoLimite: e.target.value as any })}>
                <option value="maximo">Alerta a partir do limite</option>
                <option value="minimo">Alerta abaixo do mínimo</option>
              </select>
            </div>
            <div>
              <label style={rotulo}>{f.tipoLimite === 'minimo' ? 'Mínimo' : 'Limite'}</label>
              <input style={campo} type="number" min={0} value={f.limite} onChange={e => setF({ ...f, limite: Number(e.target.value) })} />
            </div>
            <div>
              <label style={rotulo}>Situação</label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 0', fontSize: '0.9rem', color: '#0f172a' }}>
                <input type="checkbox" checked={f.ativa} onChange={e => setF({ ...f, ativa: e.target.checked })} /> Verificação ativa
              </label>
            </div>
          </div>
          <label style={rotulo}>Descrição</label>
          <textarea style={{ ...campo, minHeight: '56px' }} value={f.descricao} onChange={e => setF({ ...f, descricao: e.target.value })} />
          <label style={rotulo}>O que fazer (vai no alerta do Teams)</label>
          <textarea style={{ ...campo, minHeight: '56px' }} value={f.acao} onChange={e => setF({ ...f, acao: e.target.value })} />
        </>
      )}
      <label style={rotulo}>SQL {podeEditar && <span style={{ fontWeight: 400, color: '#64748b' }}>(roda só leitura, com tempo limite de 2 minutos)</span>}</label>
      <textarea
        style={{ ...campo, minHeight: '280px', fontFamily: 'Consolas, monospace', fontSize: '0.8rem', whiteSpace: 'pre', background: podeEditar ? 'white' : '#f8fafc' }}
        value={f.sql} readOnly={!podeEditar} spellCheck={false}
        onChange={e => setF({ ...f, sql: e.target.value })}
      />
      {erro && <div style={{ color: '#b91c1c', marginTop: '8px' }}>{erro}</div>}
    </Janela>
  );
}

const DIAS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

export function HorarioModal({ teamId, intervaloMin, horario, onClose, onSalvo }: {
  teamId: string; intervaloMin: number; horario: Horario; onClose: () => void; onSalvo: () => void;
}) {
  const [f, setF] = useState({ intervaloMin, inicio: horario.inicio, fim: horario.fim, dias: horario.dias_semana || [0, 1, 2, 3, 4] });
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  const salvar = async () => {
    setSalvando(true);
    setErro('');
    try {
      await monitorApi.atualizarConfig(teamId, { intervaloMin: f.intervaloMin, horario: { inicio: f.inicio, fim: f.fim, dias_semana: [...f.dias].sort() } });
      onSalvo();
      onClose();
    } catch (e: any) {
      setErro(e?.response?.data?.error || e.message);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Janela titulo="Horário do monitoramento" subtitulo="Fora deste horário o monitoramento automático não roda (fuso de Belém)." max="480px" onClose={onClose}
      rodape={<>
        <button style={botao()} onClick={onClose}>Cancelar</button>
        <button style={botao(true)} onClick={salvar} disabled={salvando}>{salvando ? <Loader2 size={16} className="mon-spin" /> : <Save size={16} />} Salvar</button>
      </>}
    >
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
        <div><label style={rotulo}>Início</label><input type="time" style={campo} value={f.inicio} onChange={e => setF({ ...f, inicio: e.target.value })} /></div>
        <div><label style={rotulo}>Fim</label><input type="time" style={campo} value={f.fim} onChange={e => setF({ ...f, fim: e.target.value })} /></div>
        <div><label style={rotulo}>A cada (min)</label><input type="number" min={5} max={240} style={campo} value={f.intervaloMin} onChange={e => setF({ ...f, intervaloMin: Number(e.target.value) })} /></div>
      </div>
      <label style={rotulo}>Dias</label>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        {DIAS.map((d, i) => {
          const sel = f.dias.includes(i);
          return (
            <button key={d} type="button" onClick={() => setF({ ...f, dias: sel ? f.dias.filter(x => x !== i) : [...f.dias, i] })}
              style={{ ...botao(sel), padding: '6px 12px' }}>{d}</button>
          );
        })}
      </div>
      {erro && <div style={{ color: '#b91c1c', marginTop: '8px' }}>{erro}</div>}
    </Janela>
  );
}
