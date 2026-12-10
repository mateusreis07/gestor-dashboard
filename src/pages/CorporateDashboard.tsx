import { exportDashboardToPDF } from '../utils/pdfExport';
import { useState, useEffect, useMemo } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Building2, Briefcase, Calendar, Edit, Save, X, Trash2, Plus, ArrowLeft, GraduationCap, LayoutDashboard, Settings, LogOut, BarChart2, Loader2, FileDown, RefreshCw, Radio } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, LabelList, Cell } from 'recharts';
import { loadCorporateData, saveCorporateData } from '../utils/corporateData';
import { corporateService } from '../services/corporateService';
import type { CorporateData } from '../utils/corporateData';
import styles from './TeamDashboard.module.css';
import { useLocalAgent } from '../hooks/useLocalAgent';
import { glpiAgent, AgentOfflineError, AGENT_VERSION_SIGPA } from '../services/glpiAgent';

export function CorporateDashboard() {
  const { user, role, logout } = useAuth();
  const navigate = useNavigate();
  const { teamId: paramsTeamId } = useParams<{ teamId: string }>();

  const [data, setData] = useState<CorporateData | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editData, setEditData] = useState<CorporateData | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const teamId = paramsTeamId || localStorage.getItem('gestor_current_team_id');
  const teamName = localStorage.getItem('gestor_current_team_name') || 'Equipe';

  const [currentTeam, setCurrentTeam] = useState<any>(null);

  useEffect(() => {
    const resolvedTeamId = paramsTeamId || localStorage.getItem('gestor_current_team_id') || (role === 'TEAM' && user ? user.id : null);
    if (!resolvedTeamId) return;

    if (user && (role === 'TEAM' || resolvedTeamId === user.id)) {
      setCurrentTeam({
        id: user.id,
        name: user.name || user.email,
        avatarUrl: (user as any).avatarUrl,
      });

      import('../services/teamService').then(({ teamService }) => {
        teamService.getDashboard(resolvedTeamId).then(data => {
          if (data.team?.avatarUrl) {
            setCurrentTeam((prev: any) => ({ ...prev, avatarUrl: data.team.avatarUrl }));

            const storedUserRaw = localStorage.getItem('user');
            if (storedUserRaw) {
              try {
                const storedUser = JSON.parse(storedUserRaw);
                if (storedUser.avatarUrl !== data.team.avatarUrl) {
                  storedUser.avatarUrl = data.team.avatarUrl;
                  localStorage.setItem('user', JSON.stringify(storedUser));
                  window.dispatchEvent(new Event('user-updated'));
                }
              } catch (e) { }
            }
          }
        }).catch(err => console.error(err));
      });
      return;
    }

    import('../services/teamService').then(({ managerTeamsService }) => {
      managerTeamsService.listTeams().then(teams => {
        const team = teams.find((t: any) => t.id === resolvedTeamId);
        if (team) {
          setCurrentTeam(team);
        }
      }).catch(err => console.error(err));
    });
  }, [paramsTeamId, role, user]);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const apiData = await corporateService.getCorporateData();
        if (apiData) {
          setData(apiData);
          setEditData(JSON.parse(JSON.stringify(apiData)));
        } else {
          // Fallback to local defaults if nothing on backend yet
          const loaded = loadCorporateData();
          setData(loaded);
          setEditData(JSON.parse(JSON.stringify(loaded)));
        }
      } catch (err) {
        console.error('Failed to fetch corporate data, using local fallback:', err);
        const loaded = loadCorporateData();
        setData(loaded);
        setEditData(JSON.parse(JSON.stringify(loaded)));
      }
    };

    fetchData();
  }, []);

  const handleSave = async () => {
    if (editData) {
      try {
        await corporateService.updateCorporateData(editData);
        // Backup via localStorage too
        saveCorporateData(editData);
        setData(editData);
        setIsEditing(false);
      } catch (err) {
        console.error('Failed to save to API:', err);
        alert('Erro ao salvar os institucionais no banco. Tentando salvar localmente...');
        saveCorporateData(editData);
        setData(editData);
        setIsEditing(false);
      }
    }
  };

  // Preenche "Chamados por Mês" de um ano com a contagem direto do GLPI (via agente local)
  const { runWithAgent, agentSetupModal } = useLocalAgent(AGENT_VERSION_SIGPA);
  // texto do andamento (ex.: "Buscando 2024 (2/4)..."), ou null quando parado
  const [glpiProgress, setGlpiProgress] = useState<string | null>(null);
  const isSyncingGlpi = glpiProgress !== null;
  const enMonthKeys = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const currentYear = String(new Date().getFullYear());

  // Anos que podem ser atualizados: os que já existem no painel + o ano atual (mais recente primeiro)
  const glpiYears = useMemo(() => {
    const years = new Set(Object.keys(data || {}).filter(k => /^calls\d{4}$/.test(k)).map(k => k.replace('calls', '')));
    years.add(currentYear);
    return [...years].sort((a, b) => b.localeCompare(a));
  }, [data, currentYear]);
  const [glpiYear, setGlpiYear] = useState(currentYear);

  // Busca os anos em sequência (uma consulta por vez no GLPI) e salva no fim.
  // Se um ano falhar, salva os que já deram certo.
  const syncCallsFromGlpi = async (years: string[]) => {
    if (!data) return;
    let updated = { ...data };
    const done: string[] = [];
    let error: any = null;
    try {
      for (let i = 0; i < years.length; i++) {
        const year = years[i];
        setGlpiProgress(years.length > 1 ? `Buscando ${year} (${i + 1}/${years.length})...` : `Buscando ${year} no GLPI...`);
        const { meses } = await glpiAgent.fetchCallsPerMonth(year);
        const calls: Record<string, number> = {};
        meses.forEach((m, idx) => { calls[enMonthKeys[idx]] = m.total; });
        updated = { ...updated, [`calls${year}`]: calls };
        done.push(year);
      }
    } catch (err) {
      error = err;
    }

    try {
      if (done.length > 0) {
        setGlpiProgress('Salvando...');
        await corporateService.updateCorporateData(updated);
        saveCorporateData(updated);
        setData(updated);
        setEditData(JSON.parse(JSON.stringify(updated)));
      }
    } catch (err) {
      error = error || err;
    } finally {
      setGlpiProgress(null);
    }

    if (error) {
      const base = error instanceof AgentOfflineError
        ? 'O agente foi fechado durante a consulta. Abra o agente-glpi.exe e tente de novo.'
        : error?.response?.data?.error || error?.message || 'Erro ao atualizar os chamados pelo GLPI.';
      alert(done.length > 0 ? `${base}\n\nAnos atualizados antes do erro: ${done.join(', ')}.` : base);
    }
  };

  const handleGlpiSync = (years: string[]) => runWithAgent(() => syncCallsFromGlpi(years));
  const handleGlpiSyncAll = () => {
    const years = [...glpiYears].sort();
    if (!confirm(`Atualizar pelo GLPI os chamados de todos os anos (${years.join(', ')})? Os valores atuais desses anos serão substituídos.`)) return;
    handleGlpiSync(years);
  };

  const yearsKeys = useMemo(() => {
    if (!data) return [];
    return Object.keys(data).filter(k => k.startsWith('calls')).sort();
  }, [data]);

  const totals = useMemo(() => {
    if (!data) return {};
    const t: Record<string, number> = {};
    yearsKeys.forEach(key => {
      const year = key.replace('calls', '');
      t[year] = Object.values(data[key]).reduce((a: any, b: any) => Number(a) + Number(b), 0) as number;
    });
    return t;
  }, [data, yearsKeys]);

  const ptMonths = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const enMonths = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

  const getYearData = (yearData: any) => {
    if (!yearData) return [];
    return enMonths.map((m, idx) => ({
      name: ptMonths[idx],
      value: yearData[m] || 0
    }));
  };

  const yearlyData = useMemo(() => {
    return yearsKeys.map(key => {
      const year = key.replace('calls', '');
      return { name: year, value: totals[year] || 0 };
    });
  }, [yearsKeys, totals]);

  const handleEditMonth = (yearKey: string, month: string, value: string) => {
    if (!editData) return;
    const val = parseInt(value, 10);
    setEditData({
      ...editData,
      [yearKey]: {
        ...editData[yearKey],
        [month]: isNaN(val) ? 0 : val
      }
    });
  };

  const handleCreateYear = () => {
    if (!editData) return;
    const nextYear = prompt("Digite o novo ano (ex: 2027):");
    if (!nextYear || isNaN(Number(nextYear))) return;

    setEditData({
      ...editData,
      [`calls${nextYear}`]: {
        jan: 0, feb: 0, mar: 0, apr: 0, may: 0, jun: 0, jul: 0, aug: 0, sep: 0, oct: 0, nov: 0, dec: 0
      }
    });
  };

  const handleAddProject = () => {
    if (!editData) return;
    setEditData({ ...editData, projects: [...editData.projects, "Novo Projeto"] });
  };

  const handleUpdateProject = (idx: number, val: string) => {
    if (!editData) return;
    const newProj = [...editData.projects];
    newProj[idx] = val;
    setEditData({ ...editData, projects: newProj });
  };

  const handleRemoveProject = (idx: number) => {
    if (!editData) return;
    const newProj = editData.projects.filter((_, i) => i !== idx);
    setEditData({ ...editData, projects: newProj });
  };

  const handleAddTraining = () => {
    if (!editData) return;
    setEditData({ ...editData, trainings: [...editData.trainings, { date: "", title: "Novo Treinamento" }] });
  };

  const handleUpdateTraining = (idx: number, field: 'date' | 'title', val: string) => {
    if (!editData) return;
    const newTrainings = [...editData.trainings];
    newTrainings[idx] = { ...newTrainings[idx], [field]: val };
    setEditData({ ...editData, trainings: newTrainings });
  };

  const handleRemoveTraining = (idx: number) => {
    if (!editData) return;
    const newTrainings = editData.trainings.filter((_, i) => i !== idx);
    setEditData({ ...editData, trainings: newTrainings });
  };

  const getGrowth = (current: number, previous: number) => {
    if (previous === 0) return 0;
    return (((current - previous) / previous) * 100).toFixed(1);
  };

  const KPICard = ({ year, total, previousTotal }: { year: string, total: number, previousTotal: number | null }) => {
    const growth = previousTotal !== null ? getGrowth(total, previousTotal) : null;
    const isPositive = growth ? Number(growth) > 0 : null;

    return (
      <div style={{ background: 'white', borderRadius: '12px', padding: '24px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0' }}>
        <h3 style={{ fontSize: '1rem', color: '#64748b', margin: '0 0 12px 0', fontWeight: 500 }}>Chamados {year}</h3>
        <p style={{ fontSize: '2.5rem', fontWeight: 700, color: '#14b8a6', margin: 0, letterSpacing: '-1px' }}>
          {total.toLocaleString('pt-BR')}
        </p>
        {growth !== null && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginTop: '12px', fontSize: '0.9rem', fontWeight: 500 }}>
            {isPositive ? (
              <span style={{ color: '#10b981' }}>↗ +{growth}%</span>
            ) : (
              <span style={{ color: '#ef4444' }}>↘ {growth}%</span>
            )}
            <span style={{ color: '#94a3b8', fontWeight: 400 }}>vs ano anterior</span>
          </div>
        )}
      </div>
    );
  };

  const MonthlyBarChart = ({ chartData, title, color }: { chartData: any[], title: string, color: string }) => (
    <div style={{ padding: '8px 0', flex: 1, minWidth: '45%' }}>
      <h4 style={{ fontSize: '1rem', color: '#64748b', marginBottom: '24px', fontWeight: 500 }}>{title}</h4>
      <div style={{ height: '240px', width: '100%' }}>
        <ResponsiveContainer width={isExporting ? 524 : "100%"} height={isExporting ? 240 : "100%"}>
          <BarChart data={chartData} margin={{ top: 20, right: 0, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
            <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#94a3b8', fontSize: 11 }} dy={10} />
            <YAxis axisLine={false} tickLine={false} tick={{ fill: '#94a3b8', fontSize: 11 }} />
            <Tooltip
              cursor={{ fill: 'rgba(0,0,0,0.04)' }}
              contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)' }}
            />
            <Bar isAnimationActive={false} dataKey="value" fill={color} radius={[4, 4, 0, 0]} maxBarSize={40}>
              <LabelList dataKey="value" position="top" fill="#64748b" fontSize={10} formatter={(v: any) => v > 0 ? v : ''} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );

  const YEAR_COLORS = ['#a855f7', '#f59e0b', '#14b8a6', '#0ea5e9']; // 2023, 2024, 2025, 2026

  if (!data) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc', flexDirection: 'column', gap: '16px' }}>
        <Loader2 size={40} color="#0ea5e9" style={{ animation: 'spin 1s linear infinite' }} />
        <span style={{ color: '#64748b', fontWeight: 500, fontSize: '1rem' }}>Carregando dados institucionais...</span>
        <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc', paddingBottom: '40px' }}>
      {/* ===== HEADER ===== */}
      <div className={styles.layoutContainer}>
        <header style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div className={styles.headerPanel}>
            <div className={styles.headerLeft}>
              {role === 'MANAGER' && (
                <button onClick={() => navigate('/app/overview')} className={styles.backButton}>
                  <ArrowLeft size={20} />
                </button>
              )}
              <div className={styles.teamAvatar} style={currentTeam?.avatarUrl ? { background: `url(${currentTeam.avatarUrl}) center/cover` } : { background: 'linear-gradient(135deg, #0ea5e9 0%, #2563eb 100%)' }}>
                {!currentTeam?.avatarUrl && <LayoutDashboard size={24} />}
              </div>
              <div className={styles.teamInfo}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span className={styles.roleBadge}>
                    {role === 'MANAGER' ? 'Portal Executivo' : 'Portal Operacional'}
                  </span>
                </div>
                <h1 className={styles.teamName}>
                  {currentTeam?.name || teamName}
                </h1>
              </div>
            </div>

            <div className={styles.headerActions}>
              {role !== 'MANAGER' && (
                <button
                  onClick={() => navigate(teamId ? `/app/team/${teamId}/import` : '/app/dashboard')}
                  className={styles.configButton}
                  title="Configurar Visão Oper."
                >
                  <Settings size={18} />
                  <span className="desktop-only" style={{ display: typeof window !== 'undefined' && window.innerWidth > 768 ? 'inline' : 'none' }}>Configurar Visão Oper.</span>
                </button>
              )}

              <button
                onClick={async () => {
                  setIsExporting(true);
                  // Pequeno delay para garantir que o React renderizou o botão de loading antes de travar a thread
                  setTimeout(async () => {
                    await exportDashboardToPDF('corporate-export-area', `Dashboard Institucional - ${currentTeam?.name || teamName}`);
                    setIsExporting(false);
                  }, 100);
                }}
                className={styles.configButton}
                style={{ background: '#f8fafc', borderColor: '#e2e8f0', color: '#0f172a' }}
                title="Exportar Dashboard para PDF"
              >
                {isExporting ? <Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} /> : <FileDown size={18} />}
                <span className="desktop-only">Exportar PDF</span>
              </button>

              <button onClick={() => { logout(); navigate('/welcome'); }} className={styles.backButton} style={{ borderColor: 'rgba(239,68,68,0.3)', color: '#ef4444' }} title="Sair">
                <LogOut size={18} />
              </button>
            </div>
          </div>
        </header>

        <main style={{ marginTop: '0px' }}>
          <div className={styles.tabsContainer}>
            <button
              onClick={() => navigate(role === 'MANAGER' ? (teamId ? `/app/team/${teamId}` : '/app/overview') : '/app/dashboard')}
              className={styles.tabButton}>
              <LayoutDashboard size={20} />
              Visão Operacional
            </button>
            <button
              onClick={() => navigate(role === 'MANAGER' ? (teamId ? `/app/team/${teamId}/indicadores` : '/app/overview') : '/app/indicadores')}
              className={styles.tabButton}>
              <BarChart2 size={20} />
              KPIs e Indicadores
            </button>
            <button
              onClick={() => navigate('/app/institucional')}
              className={`${styles.tabButton} ${styles.active}`}>
              <Building2 size={20} />
              Dados Institucionais
            </button>
            <button
              onClick={() => navigate(role === 'MANAGER' ? (teamId ? `/app/team/${teamId}/monitoramento` : '/app/overview') : '/app/monitoramento')}
              className={styles.tabButton}>
              <Radio size={20} />
              Monitoramento
            </button>
          </div>
        </main>
      </div>

      <div id="corporate-export-area" style={{ background: '#f8fafc', paddingBottom: '32px' }}>
        <main style={{ maxWidth: '1200px', margin: '0 auto', padding: '0 24px', display: 'flex', flexDirection: 'column', gap: '32px' }}>

          {/* PDF Header - Visible only during export */}
          {isExporting && (
            <div className="pdf-page-section" style={{ padding: '24px 0 0 0', display: 'flex', alignItems: 'center', gap: '16px', background: 'transparent' }}>
              <div style={currentTeam?.avatarUrl ? { width: '48px', height: '48px', borderRadius: '12px', background: `url(${currentTeam.avatarUrl}) center/cover` } : { width: '48px', height: '48px', borderRadius: '12px', background: 'linear-gradient(135deg, #0ea5e9 0%, #2563eb 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white' }}>
                {!currentTeam?.avatarUrl && <Building2 size={24} />}
              </div>
              <div>
                <h1 style={{ fontSize: '1.5rem', fontWeight: 700, color: '#0f172a', margin: 0 }}>
                  Dados Institucionais
                </h1>
                <p style={{ fontSize: '1rem', color: '#64748b', margin: '4px 0 0 0', fontWeight: 500 }}>
                  {currentTeam?.name || teamName}
                </p>
              </div>
            </div>
          )}

          {/* Action Bar for Institutional View (Team Editing Features) */}
          {role === 'TEAM' ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#ffffff', padding: '16px 24px', borderRadius: '16px', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(0,0,0,0.04)', marginBottom: '24px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div style={{ width: '40px', height: '40px', borderRadius: '12px', background: '#eff6ff', border: '1px solid #bfdbfe', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#3b82f6' }}>
                  <Building2 size={24} />
                </div>
                <div>
                  <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#0f172a', margin: 0 }}>Dados Institucionais</h2>
                  <p style={{ fontSize: '0.85rem', color: '#64748b', margin: '4px 0 0 0' }}>Gerenciamento de informações oficiais do setor</p>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                {!isEditing && (
                  <div
                    title="Preencher os chamados por mês direto do banco do GLPI (precisa da VPN e do agente aberto)"
                    style={{ display: 'flex', alignItems: 'center', gap: '8px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '14px', padding: '6px' }}
                  >
                    {isSyncingGlpi ? (
                      <span style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#1d4ed8', fontWeight: 700, padding: '4px 12px' }}>
                        <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> {glpiProgress}
                      </span>
                    ) : (
                      <>
                        <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#1e40af', paddingLeft: '8px' }}>GLPI:</span>
                        <select
                          value={glpiYear}
                          onChange={(e) => setGlpiYear(e.target.value)}
                          aria-label="Ano para atualizar pelo GLPI"
                          style={{ border: '1px solid #bfdbfe', background: '#ffffff', color: '#0f172a', fontWeight: 700, borderRadius: '10px', padding: '8px 10px', cursor: 'pointer', outline: 'none', fontSize: '0.95rem' }}
                        >
                          {glpiYears.map(y => <option key={y} value={y}>{y}</option>)}
                        </select>
                        <button
                          onClick={() => handleGlpiSync([glpiYear])}
                          style={{ background: '#ffffff', border: '1px solid #93c5fd', color: '#1d4ed8', padding: '8px 14px', borderRadius: '10px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700 }}
                        >
                          <RefreshCw size={16} /> Atualizar ano
                        </button>
                        <button
                          onClick={handleGlpiSyncAll}
                          style={{ background: '#2563eb', border: 'none', color: '#ffffff', padding: '9px 14px', borderRadius: '10px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700 }}
                        >
                          <RefreshCw size={16} /> Atualizar todos os anos
                        </button>
                      </>
                    )}
                  </div>
                )}
                {!isEditing && (
                  <button
                    onClick={() => setIsEditing(true)}
                    style={{ background: '#2563eb', border: 'none', color: '#ffffff', padding: '10px 20px', borderRadius: '12px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, transition: 'all 0.2s' }}
                    onMouseOver={(e) => { e.currentTarget.style.background = '#1d4ed8'; e.currentTarget.style.transform = 'translateY(-1px)'; }}
                    onMouseOut={(e) => { e.currentTarget.style.background = '#2563eb'; e.currentTarget.style.transform = 'translateY(0)'; }}
                  >
                    <Edit size={16} /> Editar Dados
                  </button>
                )}
                {isEditing && (
                  <>
                    <button
                      onClick={() => {
                        setIsEditing(false);
                        setEditData(JSON.parse(JSON.stringify(data)));
                      }}
                      style={{ background: '#ef4444', border: 'none', color: '#ffffff', padding: '10px 20px', borderRadius: '12px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700 }}
                    >
                      <X size={16} /> Cancelar
                    </button>
                    <button
                      onClick={handleSave}
                      style={{ background: '#10b981', border: 'none', color: '#ffffff', padding: '10px 20px', borderRadius: '12px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700 }}
                    >
                      <Save size={16} /> Salvar
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : null}

          {/* KPIs */}
          {!isEditing && (
            <div className="pdf-page-section" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '24px' }}>
              {yearsKeys.map((key, idx) => {
                const year = key.replace('calls', '');
                const prevKey = yearsKeys[idx - 1];
                const prevYear = prevKey ? prevKey.replace('calls', '') : null;
                return (
                  <KPICard
                    key={year}
                    year={year}
                    total={totals[year]}
                    previousTotal={prevYear ? totals[prevYear] : null}
                  />
                );
              })}
            </div>
          )}

          {agentSetupModal}

          {/* Charts: Monthly */}
          <section className="pdf-page-section" style={{ background: 'white', borderRadius: '16px', padding: '32px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '32px' }}>
              <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#1e293b', margin: 0 }}>Chamados por Mês</h2>
              {isEditing && (
                <button
                  onClick={handleCreateYear}
                  style={{ background: '#f8fafc', border: '1px solid #cbd5e1', color: '#0f172a', padding: '6px 12px', borderRadius: '6px', fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
                >
                  <Plus size={16} /> Adicionar Ano
                </button>
              )}
            </div>

            {!isEditing ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '40px', rowGap: '48px' }}>
                {yearsKeys.map((key, idx) => {
                  const year = key.replace('calls', '');
                  return (
                    <MonthlyBarChart
                      key={year}
                      title={year}
                      color={YEAR_COLORS[idx % YEAR_COLORS.length]}
                      chartData={data ? getYearData(data[key]) : []}
                    />
                  );
                })}
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '20px', overflowX: 'auto' }}>
                {(editData ? Object.keys(editData).filter(k => k.startsWith('calls')).sort() : []).map((yearKey) => (
                  <div key={yearKey} style={{ background: '#f8fafc', padding: '16px', borderRadius: '12px', minWidth: '200px' }}>
                    <h3 style={{ fontSize: '1rem', fontWeight: 600, color: '#334155', marginBottom: '16px', textAlign: 'center' }}>
                      Ano {yearKey.replace('calls', '')}
                    </h3>
                    {enMonths.map((m, idx) => (
                      <div key={m} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <span style={{ fontSize: '0.85rem', color: '#64748b', fontWeight: 500, width: '40px' }}>{ptMonths[idx]}</span>
                        <input
                          type="number"
                          value={(editData?.[yearKey as keyof CorporateData] as any)[m] || 0}
                          onChange={(e) => handleEditMonth(yearKey as any, m, e.target.value)}
                          style={{ width: '80px', padding: '6px', borderRadius: '6px', border: '1px solid #cbd5e1', textAlign: 'right' }}
                        />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Charts: Yearly Total */}
          {!isEditing && (
            <section className="pdf-page-section" style={{ background: 'white', borderRadius: '16px', padding: '32px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0' }}>
              <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#1e293b', margin: '0 0 32px 0' }}>Total de Chamados por Ano</h2>
              <div style={{ height: '350px', width: '100%' }}>
                <ResponsiveContainer width={isExporting ? 1088 : "100%"} height={isExporting ? 350 : "100%"}>
                  <BarChart data={yearlyData} margin={{ top: 30, right: 0, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#94a3b8', fontSize: 13, fontWeight: 500 }} dy={10} />
                    <YAxis axisLine={false} tickLine={false} tick={{ fill: '#94a3b8', fontSize: 11 }} />
                    <Tooltip
                      cursor={{ fill: 'rgba(0,0,0,0.04)' }}
                      contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)' }}
                      formatter={(value: any) => [Number(value).toLocaleString('pt-BR'), 'Total']}
                    />
                    <Bar isAnimationActive={false} dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={60}>
                      {yearlyData.map((_entry, index) => (
                        <Cell key={`cell-${index}`} fill={YEAR_COLORS[index % YEAR_COLORS.length]} />
                      ))}
                      <LabelList dataKey="value" position="top" fill="#64748b" fontSize={12} formatter={(v: any) => Number(v).toLocaleString('pt-BR')} />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          <div className="pdf-page-section" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(400px, 1fr))', gap: '32px' }}>
            {/* 2. Projetos Realizados */}
            <section style={{ background: 'white', borderRadius: '16px', padding: '24px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '24px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <Briefcase color="#0ea5e9" size={24} />
                  <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#1e293b', margin: 0 }}>Projetos Realizados (24-26)</h2>
                </div>
                {isEditing && (
                  <button onClick={handleAddProject} style={{ background: '#eff6ff', color: '#2563eb', border: 'none', padding: '6px 12px', borderRadius: '6px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                    <Plus size={16} /> Adicionar
                  </button>
                )}
              </div>

              {!isEditing ? (
                <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {data.projects.map((proj, idx) => (
                    <li key={idx} style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', background: '#f8fafc', padding: '16px', borderRadius: '10px' }}>
                      <div style={{ width: '8px', height: '8px', background: '#0ea5e9', borderRadius: '50%', marginTop: '6px', flexShrink: 0 }}></div>
                      <span style={{ fontSize: '0.95rem', color: '#334155', fontWeight: 500, lineHeight: 1.4 }}>{proj}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {editData?.projects.map((proj, idx) => (
                    <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <input
                        value={proj}
                        onChange={(e) => handleUpdateProject(idx, e.target.value)}
                        style={{ flex: 1, padding: '10px', borderRadius: '6px', border: '1px solid #cbd5e1' }}
                      />
                      <button onClick={() => handleRemoveProject(idx)} style={{ background: '#fee2e2', color: '#ef4444', border: 'none', padding: '10px', borderRadius: '6px', cursor: 'pointer' }}>
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 3. Treinamentos (Agenda) */}
            <section style={{ background: 'white', borderRadius: '16px', padding: '24px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '24px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <GraduationCap color="#0f766e" size={24} />
                  <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#1e293b', margin: 0 }}>Treinamentos & Workshops 2025</h2>
                </div>
                {isEditing && (
                  <button onClick={handleAddTraining} style={{ background: '#ecfdf5', color: '#10b981', border: 'none', padding: '6px 12px', borderRadius: '6px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                    <Plus size={16} /> Adicionar
                  </button>
                )}
              </div>

              {!isEditing ? (
                <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {data.trainings.map((train, idx) => (
                    <li key={idx} style={{
                      display: 'flex', alignItems: 'center', gap: '16px',
                      background: '#f8fafc', padding: '16px', borderRadius: '12px'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#14b8a6', flexShrink: 0, width: '100px' }}>
                        <Calendar size={18} />
                        <span style={{ fontSize: '0.95rem', fontWeight: 600 }}>{train.date}</span>
                      </div>
                      <span style={{ fontSize: '0.95rem', color: '#334155', fontWeight: 500 }}>{train.title}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {editData?.trainings.map((train, idx) => (
                    <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <input
                        value={train.date}
                        placeholder="DD/MM"
                        onChange={(e) => handleUpdateTraining(idx, 'date', e.target.value)}
                        style={{ width: '80px', padding: '10px', borderRadius: '6px', border: '1px solid #cbd5e1' }}
                      />
                      <input
                        value={train.title}
                        placeholder="Título do Treinamento"
                        onChange={(e) => handleUpdateTraining(idx, 'title', e.target.value)}
                        style={{ flex: 1, padding: '10px', borderRadius: '6px', border: '1px solid #cbd5e1' }}
                      />
                      <button onClick={() => handleRemoveTraining(idx)} style={{ background: '#fee2e2', color: '#ef4444', border: 'none', padding: '10px', borderRadius: '6px', cursor: 'pointer' }}>
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </main>
      </div>
    </div>
  );
}
