import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ArrowLeft, Upload, FileSpreadsheet, CheckCircle, AlertCircle, Calendar, Trash, Loader2, Database, RefreshCw } from 'lucide-react';
import { parseCSV } from '../utils/csvParser';
import { parseXlsx } from '../utils/xlsxParser';
import { saveTeamTickets, saveTeamChamados, saveMonthData, loadMonthData } from '../utils/storage';
import { teamService } from '../services/teamService';
import { glpiAgent, AgentOfflineError } from '../services/glpiAgent';
import { GlpiAgentSetupModal } from '../components/Upload/GlpiAgentSetupModal';
import type { Ticket } from '../utils/types';

export const ImportConfiguration: React.FC = () => {
  const { teamId } = useParams<{ teamId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();

  // O "time atual" é o usuário logado (ou o time selecionado pelo gestor via URL)
  const resolvedTeamId = teamId || user?.id;
  const teamName = user?.name || user?.email || 'Time';

  const [selectedMonth, setSelectedMonth] = useState<string>(new Date().toISOString().slice(0, 7));
  const [stats, setStats] = useState<{ tickets: number; chamados: number }>({ tickets: 0, chamados: 0 });
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null);
  const [lastGlpiSync, setLastGlpiSync] = useState<string | null>(null);
  const [showAgentSetup, setShowAgentSetup] = useState(false);

  // Load stats for selected month when it changes
  useEffect(() => {
    if (resolvedTeamId && selectedMonth) {
      setLoading(true);
      teamService.getDashboard(resolvedTeamId, selectedMonth)
        .then(data => {
          setStats({
            tickets: data.tickets?.length || 0,
            chamados: data.chamados?.length || 0
          });
        })
        .catch(err => {
          console.error('Failed to fetch dashboard data for import view', err);
          // Fallback to local storage if API fails or for legacy data
          const localData = loadMonthData(resolvedTeamId, selectedMonth);
          if (localData) {
            setStats({
              tickets: localData.tickets?.length || 0,
              chamados: localData.chamados?.length || 0
            });
          } else {
            setStats({ tickets: 0, chamados: 0 });
          }
        })
        .finally(() => {
          setLoading(false);
        });
    }
  }, [resolvedTeamId, selectedMonth]);

  const handleMonthChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSelectedMonth(e.target.value);
  };

  // Grava os tickets do GLPI do mês selecionado (mesmo fluxo para CSV e consulta direta ao banco)
  const persistTickets = async (teamId: string, tickets: Ticket[], origem: string) => {
    // 1. Salva no localStorage (compatibilidade com dashboard atual)
    saveMonthData(teamId, selectedMonth, { tickets });
    saveTeamTickets(teamId, tickets);

    // 2. Persiste no banco via API
    try {
      await teamService.uploadTickets(teamId, tickets, selectedMonth);
      setMessage({ type: 'success', text: `☁️ ${tickets.length} tickets ${origem} e salvos no banco para ${selectedMonth}.` });
    } catch (apiErr) {
      console.warn('API upload falhou, dados salvos localmente:', apiErr);
      setMessage({ type: 'success', text: `⚠️ ${tickets.length} tickets salvos localmente. Falha ao salvar no banco.` });
    }

    setStats(prev => ({ ...prev, tickets: tickets.length }));
  };

  const runGlpiSync = async () => {
    if (!resolvedTeamId) return;
    setLoading(true);
    setMessage(null);
    try {
      const { tickets, grupo } = await glpiAgent.fetchTickets(selectedMonth);
      if (tickets.length === 0) {
        setMessage({ type: 'error', text: `Nenhum chamado do grupo ${grupo} encontrado no GLPI para ${selectedMonth}. Nada foi alterado.` });
        return;
      }
      await persistTickets(resolvedTeamId, tickets, 'atualizados direto do GLPI');
      setLastGlpiSync(new Date().toLocaleString('pt-BR'));
    } catch (error) {
      console.error('[GLPI] Falha na sincronização:', error);
      if (error instanceof AgentOfflineError) {
        setShowAgentSetup(true); // o agente fechou no meio do caminho
        return;
      }
      const apiMsg = (error as { response?: { data?: { error?: string } } })?.response?.data?.error;
      setMessage({ type: 'error', text: apiMsg || (error instanceof Error ? error.message : 'Erro ao consultar o GLPI.') });
    } finally {
      setLoading(false);
    }
  };

  const handleGlpiSync = async () => {
    if (!resolvedTeamId) return;
    if (stats.tickets > 0 && !window.confirm(`Os ${stats.tickets} tickets já salvos em ${selectedMonth} serão substituídos pelos dados atuais do GLPI. Continuar?`)) {
      return;
    }
    setMessage(null);
    if (!(await glpiAgent.isRunning())) {
      setShowAgentSetup(true); // guia para baixar/abrir o agente; a atualização segue quando ele abrir
      return;
    }
    await runGlpiSync();
  };

  // Mantém a referência estável para o polling do modal; usa sempre o runGlpiSync mais recente
  const runGlpiSyncRef = useRef(runGlpiSync);
  runGlpiSyncRef.current = runGlpiSync;
  const handleAgentReady = useCallback(() => {
    setShowAgentSetup(false);
    runGlpiSyncRef.current();
  }, []);

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>, type: 'csv' | 'xlsx') => {
    const file = event.target.files?.[0];
    if (!file || !resolvedTeamId) return;

    setLoading(true);
    setMessage(null);

    try {
      if (type === 'csv') {
        const parsedTickets = await parseCSV(file);
        console.log('[Import] Parsed tickets:', parsedTickets);
        await persistTickets(resolvedTeamId, parsedTickets, 'importados');
      } else if (type === 'xlsx') {
        const parsedChamados = await parseXlsx(file);
        console.log('[Import] Parsed chamados:', parsedChamados);

        // 1. Salva no localStorage
        saveMonthData(resolvedTeamId, selectedMonth, { chamados: parsedChamados });
        saveTeamChamados(resolvedTeamId, new Date(selectedMonth).getMonth(), parsedChamados);

        // 2. Persiste no banco via API
        try {
          await teamService.uploadChamados(resolvedTeamId, parsedChamados, selectedMonth);
          setMessage({ type: 'success', text: `☁️ ${parsedChamados.length} chamados importados e salvos no banco para ${selectedMonth}.` });
        } catch (apiErr) {
          console.warn('API upload falhou, dados salvos localmente:', apiErr);
          setMessage({ type: 'success', text: `⚠️ ${parsedChamados.length} chamados salvos localmente. Falha ao salvar no banco.` });
        }

        setStats(prev => ({ ...prev, chamados: parsedChamados.length }));
      }
    } catch (error) {
      console.error(error);
      setMessage({ type: 'error', text: 'Erro ao processar arquivo. Verifique o formato.' });
    } finally {
      setLoading(false);
      event.target.value = '';
    }
  };

  const handleReset = async () => {
    if (!resolvedTeamId) return;
    if (!window.confirm(`TEM CERTEZA? Isso apagará os dados de tickets e chamados do mês ${selectedMonth}. Se houver dados errados, isso ajudará a limpar.`)) {
      return;
    }

    setLoading(true);
    try {
      await teamService.resetData(resolvedTeamId, selectedMonth);
      setMessage({ type: 'success', text: `Dados de ${selectedMonth} limpos com sucesso. Importe novamente.` });
      setStats({ tickets: 0, chamados: 0 });
      // Limpar localStorage deste mês
    } catch (err) {
      console.error(err);
      setMessage({ type: 'error', text: 'Erro ao limpar dados.' });
    } finally {
      setLoading(false);
    }
  };

  if (!resolvedTeamId) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc', flexDirection: 'column', gap: '16px' }}>
        <Loader2 size={40} color="#0ea5e9" style={{ animation: 'spin 1s linear infinite' }} />
        <span style={{ color: '#64748b', fontWeight: 500, fontSize: '1rem' }}>Carregando tela de importação...</span>
        <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc', padding: '40px 24px' }}>
      <div style={{ maxWidth: '800px', margin: '0 auto' }}>
        <button
          onClick={() => navigate(`/app/team/${resolvedTeamId}`)}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: '8px', cursor: 'pointer', marginBottom: '32px',
            background: '#ffffff', border: '1px solid #e2e8f0', width: '42px', height: '42px', padding: 0,
            borderRadius: '12px', justifyContent: 'center', transition: 'all 0.2s', color: '#64748b',
            boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
          }}
          title="Voltar ao Dashboard"
        >
          <ArrowLeft size={20} />
        </button>

        <header style={{ marginBottom: '32px' }}>
          <h1 style={{ fontSize: '1.8rem', fontWeight: 700, color: '#111827', marginBottom: '8px' }}>Configuração de Importação</h1>
          <p style={{ color: '#6b7280' }}>Gerencie os dados do time <strong>{teamName}</strong> por período.</p>
        </header>

        {/* MONTH SELECTION */}
        <section style={{ background: 'white', padding: '32px', borderRadius: '20px', border: '1px solid #e2e8f0', marginBottom: '32px', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
          <label style={{ display: 'block', fontWeight: 600, color: '#334155', marginBottom: '12px', fontSize: '0.95rem' }}>
            Mês de Referência
          </label>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{ position: 'relative', flex: 1 }}>
              <Calendar size={20} style={{ position: 'absolute', left: '16px', top: '50%', transform: 'translateY(-50%)', color: '#64748b' }} />
              <input
                type="month"
                value={selectedMonth}
                onChange={handleMonthChange}
                style={{
                  width: '100%', padding: '14px 14px 14px 48px',
                  fontSize: '1rem', borderRadius: '12px', border: '1px solid #cbd5e1',
                  color: '#0f172a', fontWeight: 500, boxSizing: 'border-box',
                  background: '#f8fafc', transition: 'border-color 0.2s', outline: 'none'
                }}
                onFocus={(e) => e.target.style.borderColor = '#0ea5e9'}
                onBlur={(e) => e.target.style.borderColor = '#cbd5e1'}
              />
            </div>
            <button
              onClick={handleReset}
              title={`Limpar dados de ${selectedMonth}`}
              style={{
                padding: '14px', borderRadius: '12px', border: '1px solid #fecaca',
                background: '#fef2f2', color: '#ef4444', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                transition: 'background 0.2s'
              }}
              onMouseOver={(e) => e.currentTarget.style.background = '#fee2e2'}
              onMouseOut={(e) => e.currentTarget.style.background = '#fef2f2'}
            >
              <Trash size={20} />
            </button>
          </div>
          <div style={{ marginTop: '12px', fontSize: '0.875rem', color: '#64748b', display: 'flex', gap: '24px', alignItems: 'center' }}>
            <span>Dados salvos neste mês:</span>
            {loading ? (
              <div style={{ display: 'flex', gap: '24px' }}>
                <div style={{ height: '20px', width: '80px', background: '#e2e8f0', borderRadius: '4px', animation: 'pulse 1.5s cubic-bezier(0.4, 0, 0.6, 1) infinite' }} />
                <div style={{ height: '20px', width: '90px', background: '#e2e8f0', borderRadius: '4px', animation: 'pulse 1.5s cubic-bezier(0.4, 0, 0.6, 1) infinite' }} />
                <style>{`@keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: .5; } }`}</style>
              </div>
            ) : (
              <>
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px', color: stats.tickets > 0 ? '#16a34a' : '#94a3b8' }}>
                  GLPI: <strong>{stats.tickets}</strong>
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px', color: stats.chamados > 0 ? '#16a34a' : '#94a3b8' }}>
                  JIRA: <strong>{stats.chamados}</strong>
                </span>
              </>
            )}
          </div>
        </section>

        {/* GLPI DIRETO DO BANCO */}
        <section style={{
          background: 'linear-gradient(135deg, #eff6ff 0%, #ffffff 60%)', padding: '28px 32px', borderRadius: '20px',
          border: '1px solid #bfdbfe', marginBottom: '24px', boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          display: 'flex', alignItems: 'center', gap: '24px', flexWrap: 'wrap'
        }}>
          <div style={{ width: '56px', height: '56px', background: '#dbeafe', border: '1px solid #93c5fd', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Database size={28} color="#2563eb" />
          </div>
          <div style={{ flex: '1 1 260px' }}>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: '#0f172a', marginBottom: '6px' }}>Atualizar GLPI direto do banco</h3>
            <p style={{ fontSize: '0.9rem', color: '#64748b', lineHeight: 1.5, margin: 0 }}>
              Consulta o banco do GLPI e substitui os tickets de <strong>{selectedMonth}</strong>, sem exportar planilha.
              Requer VPN e o agente GLPI aberto neste computador. Se ele não estiver aberto, mostramos como baixar e abrir.
            </p>
            {lastGlpiSync && (
              <p style={{ fontSize: '0.8rem', color: '#16a34a', marginTop: '8px', marginBottom: 0 }}>Última atualização: {lastGlpiSync}</p>
            )}
          </div>
          <button
            onClick={handleGlpiSync}
            disabled={loading}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: '8px',
              background: loading ? '#93c5fd' : '#2563eb', color: 'white', padding: '12px 24px',
              borderRadius: '12px', fontWeight: 600, cursor: loading ? 'wait' : 'pointer',
              border: 'none', transition: 'background 0.2s', flexShrink: 0
            }}
            onMouseOver={(e) => { if (!loading) e.currentTarget.style.background = '#1d4ed8'; }}
            onMouseOut={(e) => { if (!loading) e.currentTarget.style.background = '#2563eb'; }}
          >
            <RefreshCw size={18} style={loading ? { animation: 'spin 1s linear infinite' } : undefined} />
            {loading ? 'Consultando...' : 'Atualizar do GLPI'}
          </button>
          <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
        </section>

        {showAgentSetup && (
          <GlpiAgentSetupModal onClose={() => setShowAgentSetup(false)} onReady={handleAgentReady} />
        )}

        {/* UPLOAD SECTIONS */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '24px' }}>

          {/* CSV Upload */}
          <div style={{ background: 'white', padding: '32px 24px', borderRadius: '20px', border: '1px solid #e2e8f0', textAlign: 'center', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
            <div style={{ width: '56px', height: '56px', background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 20px' }}>
              <Upload size={28} color="#0ea5e9" />
            </div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: '#0f172a', marginBottom: '8px' }}>Importar GLPI (CSV)</h3>
            <p style={{ fontSize: '0.9rem', color: '#64748b', marginBottom: '28px', lineHeight: 1.5 }}>
              Carregue o arquivo CSV exportado do GLPI para o mês de <strong>{selectedMonth}</strong>.
            </p>
            <label style={{
              display: 'inline-flex', alignItems: 'center', gap: '8px',
              background: '#0ea5e9', color: 'white', padding: '12px 24px',
              borderRadius: '12px', fontWeight: 600, cursor: 'pointer',
              transition: 'all 0.2s', border: 'none'
            }}
              onMouseOver={(e) => { e.currentTarget.style.background = '#0284c7'; e.currentTarget.style.transform = 'translateY(-1px)'; }}
              onMouseOut={(e) => { e.currentTarget.style.background = '#0ea5e9'; e.currentTarget.style.transform = 'translateY(0)'; }}
            >
              <input type="file" accept=".csv" onChange={(e) => handleFileUpload(e, 'csv')} style={{ display: 'none' }} disabled={loading} />
              {loading ? 'Processando...' : 'Selecionar Arquivo CSV'}
            </label>
          </div>

          {/* JIRA Upload */}
          <div style={{ background: 'white', padding: '32px 24px', borderRadius: '20px', border: '1px solid #e2e8f0', textAlign: 'center', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
            <div style={{ width: '56px', height: '56px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 20px' }}>
              <FileSpreadsheet size={28} color="#10b981" />
            </div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: '#0f172a', marginBottom: '8px' }}>Importar JIRA (XLSX)</h3>
            <p style={{ fontSize: '0.9rem', color: '#64748b', marginBottom: '28px', lineHeight: 1.5 }}>
              Carregue a planilha XLSX exportada do Jira para o mês de <strong>{selectedMonth}</strong>.
            </p>
            <label style={{
              display: 'inline-flex', alignItems: 'center', gap: '8px',
              background: '#10b981', color: 'white', padding: '12px 24px',
              borderRadius: '12px', fontWeight: 600, cursor: 'pointer',
              transition: 'all 0.2s', border: 'none'
            }}
              onMouseOver={(e) => { e.currentTarget.style.background = '#059669'; e.currentTarget.style.transform = 'translateY(-1px)'; }}
              onMouseOut={(e) => { e.currentTarget.style.background = '#10b981'; e.currentTarget.style.transform = 'translateY(0)'; }}
            >
              <input type="file" accept=".xlsx, .xls" onChange={(e) => handleFileUpload(e, 'xlsx')} style={{ display: 'none' }} disabled={loading} />
              {loading ? 'Processando...' : 'Selecionar Arquivo XLSX'}
            </label>
          </div>
        </div>




        {
          message && (
            <div style={{
              marginTop: '32px', padding: '16px 20px', borderRadius: '12px',
              background: message.type === 'success' ? '#f0fdf4' : '#fef2f2',
              border: `1px solid ${message.type === 'success' ? '#bbf7d0' : '#fecaca'}`,
              display: 'flex', alignItems: 'center', gap: '12px',
              color: message.type === 'success' ? '#166534' : '#991b1b',
              boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
            }}>
              {message.type === 'success' ? <CheckCircle size={20} /> : <AlertCircle size={20} />}
              <span style={{ fontWeight: 500 }}>{message.text}</span>
            </div>
          )
        }
      </div>
    </div >
  );
};
