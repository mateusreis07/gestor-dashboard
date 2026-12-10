import React, { useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, CheckCircle, Filter, Minus, TrendingUp } from 'lucide-react';
import { ResponsiveContainer, LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { PageHeader } from './PageHeader';
import type { PainelSigpa, SnapshotEvolucao, SigpaLinha } from '../../services/indicadoresService';

// Réplica da página "Evolução Total SIGPA" do painel público

const DATA_IMPLANTACAO_PADRAO = '2022-09-12';
const NOMES_MESES_ABREV = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

// Uma série por gráfico: as escalas dos indicadores são muito diferentes entre si
const INDICADORES: { key: PainelSigpa; titulo: string; cor: string }[] = [
  { key: 'documentosEmitidos', titulo: 'Documentos Emitidos', cor: '#3b82f6' },
  { key: 'novosExtrajudiciais', titulo: 'Novos Extrajudiciais', cor: '#6366f1' },
  { key: 'movimentosTaxonomicos', titulo: 'Movimentos Taxonômicos', cor: '#3b82f6' },
  { key: 'evolucaoPeticionamento', titulo: 'Evolução de Peticionamento', cor: '#6366f1' },
];

const TOOLTIP_STYLE = { backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', color: 'var(--text-primary)' };

const fmt = (n: any) => Number(n).toLocaleString('pt-BR');
const fmtMes = (ano: number, mes: number) => `${NOMES_MESES_ABREV[mes - 1]}/${String(ano).slice(2)}`;
const fmtDataHora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

// Índice linear do mês (ano * 12 + mês - 1) para comparar e deslocar períodos
const idxMes = (ano: number, mes: number) => ano * 12 + mes - 1;
const deIdx = (v: number) => ({ ano: Math.floor(v / 12), mes: (v % 12) + 1 });

type Ponto = { idx: number; ano: number; mes: number; rotulo: string; quantidade: number };

// Série mensal contínua (meses sem registro entram como 0)
const montarSerie = (rows: SigpaLinha[], inicio: { ano: number; mes: number }, ate: { ano: number; mes: number }): Ponto[] | null => {
  if (!rows || rows.length === 0) return null;
  const porChave = new Map(rows.map(r => [`${Number(r.ano)}-${Number(r.mes)}`, Number(r.quantidade)]));
  const serie: Ponto[] = [];
  for (let v = idxMes(inicio.ano, inicio.mes); v <= idxMes(ate.ano, ate.mes); v++) {
    const { ano, mes } = deIdx(v);
    serie.push({ idx: v, ano, mes, rotulo: fmtMes(ano, mes), quantidade: porChave.get(`${ano}-${mes}`) || 0 });
  }
  return serie;
};

// Agregados do recorte [de, ate] e comparação com o mesmo período do ano anterior
const resumir = (serieCompleta: Ponto[], de: number, ate: number) => {
  const serie = serieCompleta.filter(p => p.idx >= de && p.idx <= ate);
  if (serie.length === 0) return null;

  const total = serie.reduce((acc, p) => acc + p.quantidade, 0);
  const pico = serie.reduce((max, p) => (p.quantidade > max.quantidade ? p : max), serie[0]);

  // Totais por ano; ano com menos de 12 meses no recorte ganha asterisco
  const anosMap = new Map<number, { total: number; meses: number }>();
  serie.forEach(p => {
    const a = anosMap.get(p.ano) || { total: 0, meses: 0 };
    anosMap.set(p.ano, { total: a.total + p.quantidade, meses: a.meses + 1 });
  });
  const anual = [...anosMap.entries()].map(([ano, a]) => ({ ano, rotulo: a.meses < 12 ? `${ano}*` : String(ano), total: a.total }));

  // Mesmo período 12 meses antes: só compara se a série cobre o período anterior inteiro
  const inicioAnterior = serie[0].idx - 12;
  const fimAnterior = serie[serie.length - 1].idx - 12;
  const cobreAnterior = serieCompleta.length > 0 && serieCompleta[0].idx <= inicioAnterior;
  const totalAnterior = cobreAnterior
    ? serieCompleta.filter(p => p.idx >= inicioAnterior && p.idx <= fimAnterior).reduce((acc, p) => acc + p.quantidade, 0)
    : null;

  return { serie, total, pico, anual, media: Math.round(total / serie.length), totalAnterior };
};

// Descreve um recorte: "2026 (jan a set)", "mar/24 a jun/25"...
const descreverPeriodo = (de: number, ate: number) => {
  const a = deIdx(de);
  const b = deIdx(ate);
  if (a.ano === b.ano) {
    return a.mes === 1 && b.mes === 12 ? String(a.ano) : `${a.ano} (${NOMES_MESES_ABREV[a.mes - 1]} a ${NOMES_MESES_ABREV[b.mes - 1]})`;
  }
  return `${fmtMes(a.ano, a.mes)} a ${fmtMes(b.ano, b.mes)}`;
};

// Variação vs mesmo período do ano anterior (cinza: volume não é bom nem ruim por si só)
function VariacaoAnterior({ atual, anterior, rotulo }: { atual: number; anterior: number | null | undefined; rotulo: string }) {
  if (anterior === null || anterior === undefined) return null;
  if (anterior === 0) return <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem', marginTop: '6px' }}>sem registros em {rotulo}</div>;
  const perc = ((atual - anterior) / anterior) * 100;
  const Icone = Math.abs(perc) < 0.05 ? Minus : perc > 0 ? ArrowUp : ArrowDown;
  return (
    <div style={{ marginTop: '6px', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
        <Icone size={14} aria-hidden="true" />
        <strong style={{ color: 'var(--text-primary)' }}>{Math.abs(perc).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</strong>
        <span>vs {rotulo}</span>
      </div>
      <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>{fmt(anterior)} no mesmo período</div>
    </div>
  );
}

type Filtro = { tipo: 'tudo' } | { tipo: 'ano'; ano: number } | { tipo: 'personalizado'; de: number; ate: number };

interface Props {
  paineis: Partial<Record<PainelSigpa, SnapshotEvolucao>>;
  onVoltar: () => void;
  // ações do time (atualizar/publicar), exibidas abaixo do cabeçalho
  acoes?: React.ReactNode;
}

export function EvolucaoSigpa({ paineis, onVoltar, acoes }: Props) {
  const [filtro, setFiltro] = useState<Filtro>({ tipo: 'tudo' });

  const linkVoltar = (
    <button type="button" onClick={onVoltar} className="link-evolucao">
      <ArrowLeft size={18} /> Voltar aos indicadores mensais
    </button>
  );

  const snapshots = Object.values(paineis).filter(Boolean) as SnapshotEvolucao[];
  if (snapshots.length === 0) {
    return (
      <div style={{ padding: '64px 0', textAlign: 'center' }}>
        {acoes}
        <h2 style={{ color: 'var(--accent-danger)' }}>Indisponível</h2>
        <p style={{ color: 'var(--text-secondary)', margin: '8px 0 24px' }}>A evolução total do SIGPA ainda não foi publicada ou está indisponível no momento.</p>
        {linkVoltar}
      </div>
    );
  }

  const implantacao = snapshots[0].implantacao || DATA_IMPLANTACAO_PADRAO;
  const [anoImpl, mesImpl, diaImpl] = implantacao.split('-').map(Number);
  const inicioGeral = { ano: anoImpl, mes: mesImpl };
  const dataImplantacaoFmt = `${String(diaImpl).padStart(2, '0')}/${String(mesImpl).padStart(2, '0')}/${anoImpl}`;
  const ate = snapshots.reduce((max, s) => (s.ate.ano * 12 + s.ate.mes > max.ano * 12 + max.mes ? s.ate : max), snapshots[0].ate);
  const publicadoEm = snapshots.reduce((max, s) => (s.publicadoEm > max ? s.publicadoEm : max), snapshots[0].publicadoEm);

  // Recorte selecionado, sempre dentro de [implantação, último mês publicado]
  const idxInicio = idxMes(inicioGeral.ano, inicioGeral.mes);
  const idxFim = idxMes(ate.ano, ate.mes);
  const anos: number[] = [];
  for (let a = inicioGeral.ano; a <= ate.ano; a++) anos.push(a);
  const limitar = (v: number) => Math.min(Math.max(v, idxInicio), idxFim);
  let de = idxInicio;
  let fim = idxFim;
  if (filtro.tipo === 'ano') {
    de = limitar(idxMes(filtro.ano, 1));
    fim = limitar(idxMes(filtro.ano, 12));
  } else if (filtro.tipo === 'personalizado') {
    de = limitar(Math.min(filtro.de, filtro.ate));
    fim = limitar(Math.max(filtro.de, filtro.ate));
  }
  const filtrado = filtro.tipo !== 'tudo';
  const descricaoPeriodo = descreverPeriodo(de, fim);
  const rotuloAnterior = descreverPeriodo(de - 12, fim - 12);
  const mesesDisponiveis: number[] = [];
  for (let v = idxFim; v >= idxInicio; v--) mesesDisponiveis.push(v);

  const indicadores = INDICADORES.map(ind => {
    const snap = paineis[ind.key];
    if (!snap) return { ...ind, pendente: true as const };
    const serieCompleta = montarSerie(snap.dados, inicioGeral, snap.ate);
    return { ...ind, pendente: false as const, ate: snap.ate, publicadoEm: snap.publicadoEm, resumo: serieCompleta ? resumir(serieCompleta, de, fim) : null };
  });

  const estiloChip = (ativo: boolean): React.CSSProperties => ({
    padding: '6px 14px', borderRadius: '999px', fontSize: '0.9rem', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
    border: `1px solid ${ativo ? 'var(--accent-primary)' : 'var(--border-color)'}`,
    background: ativo ? 'var(--accent-primary)' : 'var(--bg-secondary)',
    color: ativo ? 'white' : 'var(--text-primary)',
  });
  const estiloSelect: React.CSSProperties = { padding: '6px 10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-secondary)', color: 'var(--text-primary)', fontWeight: 600, fontFamily: 'inherit' };

  return (
    <div>
      <PageHeader title="Evolução Total SIGPA">
        <div style={{ marginTop: '24px', display: 'inline-flex', alignItems: 'center', gap: '16px', background: 'rgba(255,255,255,0.1)', backdropFilter: 'blur(10px)', padding: '12px 24px', borderRadius: '16px' }}>
          <div>
            <span style={{ fontSize: '0.9rem', opacity: 0.8, display: 'block' }}>Período</span>
            <strong style={{ fontSize: '1.2rem' }}>{descricaoPeriodo}</strong>
          </div>
          <div style={{ width: '1px', height: '40px', background: 'rgba(255,255,255,0.2)' }}></div>
          <div style={{ textAlign: 'left' }}>
            <span style={{ fontSize: '0.8rem', opacity: 0.8, display: 'flex', alignItems: 'center', gap: '4px' }}>
              <CheckCircle size={14} /> Atualizado em
            </span>
            <strong style={{ fontSize: '1rem' }}>{new Date(publicadoEm).toLocaleString('pt-BR')}</strong>
          </div>
        </div>
      </PageHeader>

      {acoes}

      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--accent-primary)', marginBottom: '24px', flexWrap: 'wrap' }}>
        <TrendingUp size={24} />
        <h2 style={{ fontSize: '1.5rem', margin: 0, fontWeight: 800 }}>
          {filtrado ? `Período: ${descricaoPeriodo}` : `Desde a implantação do sistema (${dataImplantacaoFmt})`}
        </h2>
        <div style={{ marginLeft: 'auto' }}>{linkVoltar}</div>
      </div>

      {/* Filtro de período */}
      <div className="glass-panel" role="group" aria-label="Filtrar período" style={{ padding: '16px 20px', marginBottom: '24px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--text-secondary)', fontWeight: 700, marginRight: '4px' }}>
          <Filter size={16} aria-hidden="true" /> Período:
        </span>
        <button type="button" aria-pressed={filtro.tipo === 'tudo'} style={estiloChip(filtro.tipo === 'tudo')} onClick={() => setFiltro({ tipo: 'tudo' })}>
          Todo o período
        </button>
        {anos.map(a => {
          const ativo = filtro.tipo === 'ano' && filtro.ano === a;
          return (
            <button key={a} type="button" aria-pressed={ativo} style={estiloChip(ativo)} onClick={() => setFiltro({ tipo: 'ano', ano: a })}>
              {a}
            </button>
          );
        })}
        <button type="button" aria-pressed={filtro.tipo === 'personalizado'} style={estiloChip(filtro.tipo === 'personalizado')} onClick={() => setFiltro({ tipo: 'personalizado', de, ate: fim })}>
          Personalizado
        </button>
        {filtro.tipo === 'personalizado' && (
          <span style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--text-secondary)', fontWeight: 600 }}>
              De
              <select value={filtro.de} onChange={(e) => setFiltro({ ...filtro, de: Number(e.target.value) })} style={estiloSelect}>
                {mesesDisponiveis.map(v => <option key={v} value={v}>{fmtMes(deIdx(v).ano, deIdx(v).mes)}</option>)}
              </select>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--text-secondary)', fontWeight: 600 }}>
              Até
              <select value={filtro.ate} onChange={(e) => setFiltro({ ...filtro, ate: Number(e.target.value) })} style={estiloSelect}>
                {mesesDisponiveis.map(v => <option key={v} value={v}>{fmtMes(deIdx(v).ano, deIdx(v).mes)}</option>)}
              </select>
            </label>
          </span>
        )}
      </div>

      {/* Totais acumulados */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '24px', marginBottom: '32px' }}>
        {indicadores.map(ind => (!ind.pendente && ind.resumo ? (
          <div key={ind.key} className="glass-panel" style={{ padding: '24px' }}>
            <h3 style={{ color: 'var(--text-secondary)', fontSize: '1rem', fontWeight: 600, marginBottom: '12px' }}>{ind.titulo}</h3>
            <div style={{ fontSize: '2.2rem', fontWeight: 800, color: 'var(--text-primary)', lineHeight: 1.1 }}>{fmt(ind.resumo.total)}</div>
            <div style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginTop: '8px' }}>
              {filtrado ? `total em ${descricaoPeriodo}` : 'total acumulado desde a implantação'}
            </div>
            {filtrado && <VariacaoAnterior atual={ind.resumo.total} anterior={ind.resumo.totalAnterior} rotulo={rotuloAnterior} />}
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginTop: '12px', paddingTop: '10px', borderTop: '1px solid var(--border-color)', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              <CheckCircle size={13} color="#10b981" aria-hidden="true" />
              Atualizado em {fmtDataHora(ind.publicadoEm)}
            </div>
          </div>
        ) : null))}
      </div>

      {/* Um bloco por indicador: série mensal + totais por ano */}
      {indicadores.map(ind => {
        if (ind.pendente || !ind.resumo) return (
          <section key={ind.key} className="glass-panel" style={{ padding: '24px', marginBottom: '24px' }}>
            <h3 style={{ textTransform: 'uppercase', color: '#6366f1', letterSpacing: '2px', fontSize: '1.2rem', fontWeight: 800, margin: 0 }}>{ind.titulo}</h3>
            <p style={{ color: 'var(--text-secondary)', marginTop: '12px' }}>
              {ind.pendente ? 'Evolução deste painel ainda não publicada.' : 'Sem registros no período.'}
            </p>
          </section>
        );

        const r = ind.resumo;
        const ultimoIdx = r.serie.length - 1;
        const picoIdx = r.serie.indexOf(r.pico);
        // Até 13 meses: rótulo em todos os pontos. Séries longas: só no pico e no último mês
        const rotularTodos = r.serie.length <= 13;
        const rotularUltimo = ultimoIdx - picoIdx > 3;
        const comAnual = r.anual.length > 1;
        const renderRotulo = ({ x, y, index, value }: any) => {
          if (!rotularTodos && index !== picoIdx && !(index === ultimoIdx && rotularUltimo)) return null;
          return (
            <text key={`rot-${index}`} x={x} y={y - 12} fill="var(--text-primary)" fontSize={11} fontWeight="bold" textAnchor={rotularTodos && index === 0 ? 'start' : index === ultimoIdx && !rotularTodos ? 'end' : 'middle'}>
              {fmt(value)}
            </text>
          );
        };

        return (
          <section key={ind.key} className="glass-panel" style={{ padding: '24px', marginBottom: '24px' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
              <h3 style={{ textTransform: 'uppercase', color: '#6366f1', letterSpacing: '2px', fontSize: '1.2rem', fontWeight: 800, margin: 0 }}>{ind.titulo}</h3>
              <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                <span>Média mensal: <strong style={{ color: 'var(--text-primary)' }}>{fmt(r.media)}</strong></span>
                <span>Pico: <strong style={{ color: 'var(--text-primary)' }}>{fmt(r.pico.quantidade)}</strong> em {r.pico.rotulo}</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <CheckCircle size={14} color="#10b981" aria-hidden="true" />
                  Atualizado em <strong style={{ color: 'var(--text-primary)' }}>{fmtDataHora(ind.publicadoEm)}</strong> · dados até {fmtMes(ind.ate.ano, ind.ate.mes)}
                </span>
              </div>
            </div>

            <div className="evolucao-grid" style={comAnual ? undefined : { gridTemplateColumns: '1fr' }}>
              <div>
                <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 600, marginBottom: '8px' }}>Por mês</div>
                <ResponsiveContainer width="100%" height={300}>
                  <LineChart data={r.serie} margin={{ top: 30, right: 24, left: 10, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
                    <XAxis dataKey="rotulo" stroke="var(--text-secondary)" tick={{ fontSize: 11 }} minTickGap={rotularTodos ? 4 : 24} axisLine={{ stroke: 'var(--chart-grid)' }} />
                    <YAxis stroke="var(--text-secondary)" tick={{ fontSize: 11 }} tickFormatter={fmt} axisLine={false} tickLine={false} width={60} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v: any) => [fmt(v), ind.titulo]} />
                    <Line type="linear" dataKey="quantidade" stroke={ind.cor} strokeWidth={2} dot={r.serie.length <= 24 ? { r: 3 } : false} activeDot={{ r: 5, strokeWidth: 2, stroke: 'var(--bg-secondary)' }} label={renderRotulo} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              {comAnual && (
                <div>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 600, marginBottom: '8px' }}>Total por ano</div>
                  <ResponsiveContainer width="100%" height={300}>
                    <BarChart data={r.anual} margin={{ top: 30, right: 10, left: 10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
                      <XAxis dataKey="rotulo" stroke="var(--text-secondary)" tick={{ fontSize: 11 }} axisLine={{ stroke: 'var(--chart-grid)' }} />
                      <YAxis hide />
                      <Tooltip cursor={{ fill: 'var(--hover-overlay)' }} contentStyle={TOOLTIP_STYLE} formatter={(v: any) => [fmt(v), 'Total no ano']} />
                      <Bar dataKey="total" fill={ind.cor} radius={[4, 4, 0, 0]} label={{ position: 'top', fill: 'var(--text-primary)', fontSize: 11, fontWeight: 600, formatter: fmt }} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </section>
        );
      })}

      <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', marginTop: '8px' }}>
        * Ano parcial: não contempla os 12 meses no período exibido. O mês da implantação conta a partir de {dataImplantacaoFmt}. Cada painel traz dados até o último mês completo na data da sua atualização.
        {filtrado && ' A comparação com o mesmo período do ano anterior só aparece quando esse período existe inteiro desde a implantação.'}
      </p>
    </div>
  );
}
