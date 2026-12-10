import { useEffect, useState } from 'react';
import { Activity, Database, CheckCircle, TrendingUp } from 'lucide-react';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip, Legend, BarChart, Bar, XAxis, YAxis, CartesianGrid, LineChart, Line, ReferenceLine } from 'recharts';
import { PageHeader } from './PageHeader';
import type { SnapshotMes, SigpaLinha } from '../../services/indicadoresService';

// Réplica da página mensal do painel público (indicadores-mppa.vercel.app)

const NOMES_MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const TYPE_COLORS: Record<string, string> = { 'Incidente': '#3b82f6', 'Requisição': '#475569' };
const TOP_COLORS = ['#8884d8', '#82ca9d', '#ffc658', '#ff7300', '#00C49F', '#FFBB28', '#FF8042', '#a4de6c', '#d0ed57', '#8dd1e1'];
const TOOLTIP_STYLE = { backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', color: 'var(--text-primary)' };
const SEM_DADOS = { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' } as const;

const formatSigpaTick = (tickItem: string) => {
  if (!tickItem) return '';
  const [m, y] = tickItem.split('-');
  return `${NOMES_MESES[Number(m) - 1].substring(0, 3).toLowerCase()}/${y.substring(2)}`;
};

const renderSigpaLabel = (props: any) => {
  const { x, y, value } = props;
  return (
    <text x={x} y={y - 12} fill="var(--text-primary)" fontSize={11} textAnchor="middle" fontWeight="bold">
      {Number(value).toLocaleString('pt-BR')}
    </text>
  );
};

const renderLegendText = (value: string) => <span style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{value}</span>;

const renderCustomizedLabel = ({ cx, cy, midAngle, innerRadius, outerRadius, percent, index, value, name, fill }: any) => {
  if (value === 0) return null;
  const RADIAN = Math.PI / 180;
  const isVerySmall = percent < 0.05;
  const radiusMultiplier = isVerySmall ? 1.2 + (index * 0.25) : 1.4;
  const yOffset = isVerySmall ? (index * 18) - 30 : 0;
  const radius = innerRadius + (outerRadius - innerRadius) * radiusMultiplier;
  const x = cx + radius * Math.cos(-midAngle * RADIAN);
  const y = cy + radius * Math.sin(-midAngle * RADIAN) + yOffset;
  return (
    <text x={x} y={y} fill={fill || 'var(--text-primary)'} textAnchor={x > cx ? 'start' : 'end'} dominantBaseline="central" fontSize="13" fontWeight="600">
      {`${name}: ${value} - (${(percent * 100).toFixed(1)}%)`}
    </text>
  );
};

const SIGPA_GRAFICOS: { key: 'documentosEmitidos' | 'novosExtrajudiciais' | 'movimentosTaxonomicos' | 'evolucaoPeticionamento'; titulo: string; cor: string }[] = [
  { key: 'documentosEmitidos', titulo: 'Documentos Emitidos', cor: '#3b82f6' },
  { key: 'novosExtrajudiciais', titulo: 'Novos Extrajudiciais', cor: '#6366f1' },
  { key: 'movimentosTaxonomicos', titulo: 'Movimentos Taxonômicos', cor: '#3b82f6' },
  { key: 'evolucaoPeticionamento', titulo: 'Evolução de Peticionamento', cor: '#6366f1' },
];

interface Props {
  snapshot: SnapshotMes;
  // meses que aparecem no seletor do cabeçalho
  opcoesMeses: { chave: string; rotulo: string }[];
  mesSelecionado: string;
  onMudarMes: (chave: string) => void;
  onVerEvolucao: () => void;
  // texto do "Atualizado em" (ex.: prévia ainda não publicada)
  rotuloAtualizacao?: string;
}

export function PainelMensal({ snapshot, opcoesMeses, mesSelecionado, onMudarMes, onVerEvolucao, rotuloAtualizacao }: Props) {
  const [hiddenTipos, setHiddenTipos] = useState<string[]>([]);
  const [hiddenStatus, setHiddenStatus] = useState<string[]>([]);

  useEffect(() => { setHiddenTipos([]); setHiddenStatus([]); }, [snapshot]);

  const toggle = (setter: React.Dispatch<React.SetStateAction<string[]>>) => (e: any) => {
    const name = e.value;
    setter(prev => (prev.includes(name) ? prev.filter(t => t !== name) : [...prev, name]));
  };

  const { periodo, publicadoEm, dados } = snapshot;
  const { resumo = [], historico = [], topRequerentes = [], topCategorias = [], efetividadeData = [], chamadosPorAnalista = [], sigpa } = dados;

  const totalGeral = resumo.reduce((acc, curr) => acc + curr.value, 0);

  let efetividade: { total: number; resolvidos: number; pendentes: number; percResolvidos: string; percPendentes: string } | null = null;
  if (efetividadeData.length > 0) {
    const resolvidosList = ['fechado', 'fechado (com sucesso)', 'resolvido'];
    const totalStatus = efetividadeData.reduce((acc, curr) => acc + curr.total, 0);
    const resolvidos = efetividadeData.filter(i => resolvidosList.includes((i.status || '').toLowerCase())).reduce((acc, curr) => acc + curr.total, 0);
    const pendentes = totalStatus - resolvidos;
    efetividade = {
      total: totalStatus,
      resolvidos,
      pendentes,
      percResolvidos: totalStatus > 0 ? ((resolvidos / totalStatus) * 100).toFixed(1) : '0',
      percPendentes: totalStatus > 0 ? ((pendentes / totalStatus) * 100).toFixed(1) : '0',
    };
  }

  const titulares = chamadosPorAnalista.filter(a => !a.suplente);
  const totalTitulares = titulares.reduce((acc, curr) => acc + curr.total, 0);
  const mediaAnalistas = titulares.length > 0 ? totalTitulares / titulares.length : 0;
  const temSuplentes = chamadosPorAnalista.some(a => a.suplente);
  const nomeCurto = (nome: string) => {
    const partes = nome.split(' ');
    return partes.length > 1 ? `${partes[0]} ${partes[partes.length - 1]}` : nome;
  };

  return (
    <div>
      <PageHeader title={`INDICADORES ${NOMES_MESES[periodo.mes - 1]} ${periodo.ano}`}>
        <div style={{ marginTop: '24px', display: 'inline-flex', alignItems: 'center', gap: '16px', background: 'rgba(255,255,255,0.1)', backdropFilter: 'blur(10px)', padding: '12px 24px', borderRadius: '16px' }}>
          <div>
            <span style={{ fontSize: '0.9rem', opacity: 0.8, display: 'block' }}>Período Base</span>
            {opcoesMeses.length > 1 ? (
              <select
                value={mesSelecionado}
                onChange={(e) => onMudarMes(e.target.value)}
                aria-label="Selecionar mês"
                style={{ fontSize: '1.2rem', fontWeight: 700, color: 'white', background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.3)', borderRadius: '8px', padding: '4px 8px', cursor: 'pointer' }}
              >
                {opcoesMeses.map(m => (
                  <option key={m.chave} value={m.chave} style={{ color: '#0f172a' }}>{m.rotulo}</option>
                ))}
              </select>
            ) : (
              <strong style={{ fontSize: '1.2rem' }}>{NOMES_MESES[periodo.mes - 1]} de {periodo.ano}</strong>
            )}
          </div>
          <div style={{ width: '1px', height: '40px', background: 'rgba(255,255,255,0.2)' }}></div>
          <div style={{ textAlign: 'left' }}>
            <span style={{ fontSize: '0.8rem', opacity: 0.8, display: 'flex', alignItems: 'center', gap: '4px' }}>
              <CheckCircle size={14} /> Atualizado em
            </span>
            <strong style={{ fontSize: '1rem' }}>{rotuloAtualizacao || new Date(publicadoEm).toLocaleString('pt-BR')}</strong>
          </div>
        </div>
      </PageHeader>

      {/* --- DADOS GLPI --- */}
      <div style={{ marginBottom: '24px', display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--accent-primary)' }}>
        <Database size={24} />
        <h2 style={{ fontSize: '1.5rem', margin: 0, fontWeight: 800 }}>Dados GLPI</h2>
      </div>

      {/* Resumo */}
      <div className="ind-grid-3" style={{ marginBottom: '24px' }}>
        <div className="glass-panel" style={{ padding: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
            <h3 style={{ color: 'var(--text-secondary)', fontSize: '1rem', fontWeight: 600 }}>Total Geral</h3>
            <Activity style={{ color: '#6366f1' }} size={24} />
          </div>
          <div style={{ fontSize: '2.5rem', fontWeight: 800, color: 'var(--text-primary)' }}>{totalGeral}</div>
        </div>
        {resumo.map((item, index) => (
          <div key={index} className="glass-panel" style={{ padding: '24px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
              <h3 style={{ color: 'var(--text-secondary)', fontSize: '1rem', fontWeight: 600 }}>{item.name}s</h3>
              <Activity style={{ color: TYPE_COLORS[item.name] }} size={24} />
            </div>
            <div style={{ fontSize: '2.5rem', fontWeight: 800, color: 'var(--text-primary)', display: 'flex', alignItems: 'baseline', gap: '12px' }}>
              {item.value}
              <span style={{ fontSize: '1rem', color: 'var(--text-secondary)', fontWeight: 500 }}>
                ({totalGeral > 0 ? ((item.value / totalGeral) * 100).toFixed(1) : 0}%)
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="ind-grid-2" style={{ marginTop: '24px' }}>
        {/* 1. Chamados por Tipo */}
        <div className="glass-panel chart-container" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="chart-header" style={{ marginBottom: "8px" }}>Chamados por Tipo</div>
          {resumo.length > 0 ? (
            <ResponsiveContainer width="100%" height={350}>
              <PieChart>
                <Pie data={resumo.map(d => ({ ...d, value: hiddenTipos.includes(d.name) ? 0 : d.value }))} cx="50%" cy="50%" outerRadius={100} dataKey="value" label={renderCustomizedLabel} labelLine={true}>
                  {resumo.map((entry, index) => <Cell key={`cell-${index}`} fill={TYPE_COLORS[entry.name] || '#10b981'} />)}
                </Pie>
                <Tooltip formatter={(value: any, name: any) => [value, name]} contentStyle={TOOLTIP_STYLE} />
                <Legend verticalAlign="bottom" height={36} onClick={toggle(setHiddenTipos)} formatter={renderLegendText} wrapperStyle={{ cursor: 'pointer' }} />
              </PieChart>
            </ResponsiveContainer>
          ) : <div style={SEM_DADOS}>Nenhum dado de chamados encontrado.</div>}
        </div>

        {/* 2. Histórico */}
        <div className="glass-panel chart-container" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="chart-header">Histórico de Chamados</div>
          {historico.length > 0 ? (
            <ResponsiveContainer width="100%" height={350}>
              <BarChart data={historico} margin={{ top: 30, right: 10, left: 0, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
                <XAxis dataKey="name" interval={0} stroke="var(--text-secondary)" axisLine={{ stroke: 'var(--chart-grid)' }} tick={{ fontSize: 10 }} />
                <YAxis stroke="var(--text-secondary)" axisLine={{ stroke: 'var(--chart-grid)' }} tick={{ fontSize: 10 }} />
                <Tooltip cursor={{ fill: 'var(--hover-overlay)' }} contentStyle={TOOLTIP_STYLE} labelFormatter={(label: any) => `Mês: ${label}`} formatter={(value: any) => [value, 'Total']} />
                <Bar dataKey="total" fill="#4f46e5" radius={[4, 4, 0, 0]} label={{ position: 'top', fill: 'var(--text-primary)', fontSize: 11, fontWeight: 600 }}>
                  {historico.map((_, index) => <Cell key={`cell-${index}`} fill="#60a5fa" />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : <div style={SEM_DADOS}>Sem dados de histórico.</div>}
        </div>

        {/* 3. Top 10 Requerentes */}
        <div className="glass-panel chart-container" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="chart-header">Top 10 Requerentes</div>
          {topRequerentes.length > 0 ? (
            <ResponsiveContainer width="100%" height={400}>
              <BarChart layout="vertical" data={topRequerentes} margin={{ top: 20, right: 30, left: 10, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--chart-grid)" />
                <XAxis type="number" stroke="var(--text-secondary)" axisLine={{ stroke: 'var(--chart-grid)' }} />
                <YAxis dataKey="requerente" type="category" stroke="var(--text-secondary)" width={150} tick={{ fontSize: 9, fill: 'var(--text-primary)' }} axisLine={false} tickLine={false} />
                <Tooltip cursor={{ fill: 'var(--hover-overlay)' }} contentStyle={TOOLTIP_STYLE} />
                <Bar dataKey="total" radius={[0, 4, 4, 0]} label={{ position: 'right', fill: 'var(--text-primary)', fontWeight: 600, fontSize: 11 }}>
                  {topRequerentes.map((_, index) => <Cell key={`cell-${index}`} fill={TOP_COLORS[index % TOP_COLORS.length]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : <div style={SEM_DADOS}>Sem dados de requerentes.</div>}
        </div>

        {/* 4. Top 5 Categorias */}
        <div className="glass-panel chart-container" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="chart-header">Top 5 Categorias</div>
          {topCategorias.length > 0 ? (
            <ResponsiveContainer width="100%" height={400}>
              <BarChart layout="vertical" data={topCategorias} margin={{ top: 20, right: 30, left: 10, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--chart-grid)" />
                <XAxis type="number" stroke="var(--text-secondary)" axisLine={{ stroke: 'var(--chart-grid)' }} />
                <YAxis dataKey="categoria" type="category" stroke="var(--text-secondary)" width={190} tick={{ fontSize: 10, fill: 'var(--text-primary)' }} axisLine={false} tickLine={false} />
                <Tooltip cursor={{ fill: 'var(--hover-overlay)' }} contentStyle={TOOLTIP_STYLE} />
                <Bar dataKey="total" radius={[0, 4, 4, 0]} label={{ position: 'right', fill: 'var(--text-primary)', fontWeight: 600, fontSize: 11 }}>
                  {topCategorias.map((_, index) => <Cell key={`cell-${index}`} fill={TOP_COLORS[index % TOP_COLORS.length]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : <div style={SEM_DADOS}>Sem dados de categorias.</div>}
        </div>
      </div>

      {/* Índice de Efetividade e Status dos Chamados */}
      <div className="ind-grid-2" style={{ marginTop: '24px' }}>
        <div className="glass-panel chart-container" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="chart-header" style={{ marginBottom: "8px" }}>Índice de Efetividade</div>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
            {efetividade ? (
              <div style={{ maxWidth: '800px', textAlign: 'center', fontSize: '1.1rem', lineHeight: 1.6, color: 'var(--text-primary)' }}>
                <p style={{ marginBottom: '24px' }}>
                  O índice de efetividade é a quantidade de chamados entrados/chamados fechados,
                  resultado do mês de <strong>{NOMES_MESES[periodo.mes - 1]} de {periodo.ano}</strong> foi
                  <span style={{ color: '#6366f1', fontWeight: 'bold', marginLeft: '6px', marginRight: '6px' }}>{efetividade.percResolvidos}%</span>
                  com a quantidade de <span style={{ fontWeight: 'bold' }}>{efetividade.resolvidos.toLocaleString('pt-BR')}</span> chamados <span style={{ color: '#10b981', fontWeight: 'bold' }}>RESOLVIDOS</span>.
                </p>
                <div style={{ display: 'inline-block', textAlign: 'left', background: 'var(--hover-overlay)', padding: '16px 32px', borderRadius: '12px', marginTop: '8px' }}>
                  <div style={{ fontSize: '1.1rem', marginBottom: '8px', fontWeight: 'bold', color: 'var(--text-secondary)' }}>
                    - PENDENTES - {efetividade.pendentes.toLocaleString('pt-BR')} ({efetividade.percPendentes}%)
                  </div>
                  <div style={{ fontSize: '1.1rem', fontWeight: 'bold', color: '#10b981' }}>
                    - RESOLVIDOS - {efetividade.resolvidos.toLocaleString('pt-BR')} ({efetividade.percResolvidos}%)
                  </div>
                </div>
              </div>
            ) : <div style={{ color: 'var(--text-secondary)' }}>Sem dados de efetividade.</div>}
          </div>
        </div>

        <div className="glass-panel chart-container" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="chart-header" style={{ marginBottom: "8px" }}>Status dos Chamados</div>
          {efetividadeData.length > 0 ? (
            <ResponsiveContainer width="100%" height={350}>
              <PieChart>
                <Pie data={efetividadeData.map(d => ({ name: d.status, value: hiddenStatus.includes(d.status) ? 0 : d.total }))} cx="50%" cy="50%" outerRadius={100} dataKey="value" label={renderCustomizedLabel} labelLine={true}>
                  {efetividadeData.map((entry, index) => {
                    let color = TOP_COLORS[index % TOP_COLORS.length];
                    const s = (entry.status || '').toLowerCase();
                    if (s.includes('fechado')) color = '#10b981';
                    if (s.includes('resolvido')) color = '#475569';
                    if (s.includes('pendente') || s.includes('novo') || s.includes('em andamento')) color = '#3b82f6';
                    return <Cell key={`cell-${index}`} fill={color} />;
                  })}
                </Pie>
                <Tooltip formatter={(value: any, name: any) => [value, name]} contentStyle={TOOLTIP_STYLE} />
                <Legend verticalAlign="bottom" height={36} onClick={toggle(setHiddenStatus)} formatter={renderLegendText} wrapperStyle={{ cursor: 'pointer' }} />
              </PieChart>
            </ResponsiveContainer>
          ) : <div style={SEM_DADOS}>Sem dados de status.</div>}
        </div>
      </div>

      {/* Média de Chamados por Analista (titulares + suplentes que atenderam no mês) */}
      {chamadosPorAnalista.length > 0 && (
        <div className="glass-panel chart-container" style={{ display: 'flex', flexDirection: 'column', marginTop: '24px' }}>
          <div className="chart-header">Média de Chamados por Analista</div>
          <div style={{ textAlign: 'center', color: 'var(--text-secondary)', marginBottom: '8px' }}>
            Total do mês: <strong style={{ color: 'var(--text-primary)', fontSize: '1.3rem' }}>{totalGeral.toLocaleString('pt-BR')}</strong> chamados
            <span style={{ margin: '0 12px', opacity: 0.5 }}>|</span>
            Média por analista: <strong style={{ color: '#f59e0b', fontSize: '1.3rem' }}>{mediaAnalistas.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}</strong>
            {' '}({totalTitulares.toLocaleString('pt-BR')} / {titulares.length} analistas)
            <div style={{ fontSize: '0.8rem', opacity: 0.8, marginTop: '4px' }}>
              {temSuplentes && 'Suplentes em cinza, fora do cálculo da média. '}
              Chamados atendidos por mais de um técnico contam para cada um deles.
            </div>
          </div>
          <ResponsiveContainer width="100%" height={350}>
            <BarChart data={chamadosPorAnalista} margin={{ top: 30, right: 30, left: 0, bottom: 20 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
              <XAxis dataKey="analista" interval={0} tickFormatter={nomeCurto} stroke="var(--text-secondary)" axisLine={{ stroke: 'var(--chart-grid)' }} tick={{ fontSize: 11, fill: 'var(--text-primary)' }} />
              <YAxis stroke="var(--text-secondary)" axisLine={{ stroke: 'var(--chart-grid)' }} tick={{ fontSize: 10 }} />
              <Tooltip
                cursor={{ fill: 'var(--hover-overlay)' }}
                contentStyle={TOOLTIP_STYLE}
                labelFormatter={(nome: any) => (chamadosPorAnalista.find(a => a.analista === nome)?.suplente ? `${nome} (suplente)` : nome)}
                formatter={(value: any) => [value, 'Chamados']}
              />
              <ReferenceLine y={mediaAnalistas} stroke="#f59e0b" strokeDasharray="6 4" strokeWidth={2} label={{ value: `Média: ${mediaAnalistas.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}`, position: 'insideTopRight', fill: '#f59e0b', fontSize: 12, fontWeight: 700 }} />
              <Bar dataKey="total" radius={[4, 4, 0, 0]} maxBarSize={90} label={{ position: 'top', fill: 'var(--text-primary)', fontSize: 11, fontWeight: 600 }}>
                {chamadosPorAnalista.map((entry, index) => <Cell key={`cell-${index}`} fill={entry.suplente ? '#94a3b8' : TOP_COLORS[index % TOP_COLORS.length]} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* --- DADOS SIGPA --- */}
      {sigpa && (
        <div style={{ marginTop: '48px', borderTop: '1px solid var(--border-color)', paddingTop: '32px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--accent-primary)', marginBottom: '24px', flexWrap: 'wrap' }}>
            <Database size={24} />
            <h2 style={{ fontSize: '1.5rem', margin: 0, fontWeight: 800 }}>Indicadores SIGPA (PostgreSQL)</h2>
            <button type="button" onClick={onVerEvolucao} className="link-evolucao" style={{ marginLeft: 'auto' }}>
              <TrendingUp size={18} /> Ver evolução total
            </button>
          </div>

          <div className="ind-grid-2">
            {SIGPA_GRAFICOS.map(g => (
              <div key={g.key} className="glass-panel chart-container" style={{ display: 'flex', flexDirection: 'column' }}>
                <div className="chart-header" style={{ marginBottom: '16px' }}>{g.titulo}</div>
                <ResponsiveContainer width="100%" height={300}>
                  <LineChart data={(sigpa[g.key] || []) as SigpaLinha[]} margin={{ top: 30, right: 30, left: 10, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
                    <XAxis dataKey="mes_ano" tickFormatter={formatSigpaTick} stroke="var(--text-secondary)" tick={{ fontSize: 11 }} axisLine={{ stroke: 'var(--chart-grid)' }} />
                    <YAxis stroke="var(--text-secondary)" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px' }} labelFormatter={(l: any) => formatSigpaTick(l)} />
                    <Line type="linear" dataKey="quantidade" stroke={g.cor} strokeWidth={3} dot={{ r: 4, strokeWidth: 2, fill: 'var(--bg-secondary)' }} activeDot={{ r: 6 }} label={renderSigpaLabel} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
