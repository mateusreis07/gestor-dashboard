import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { MonitorProvider } from './context/MonitorContext';
import { ProtectedRoute } from './components/Auth/ProtectedRoute';
import { RootRedirect } from './pages/RootRedirect';
import { Welcome } from './pages/Welcome';
import { Setup } from './pages/Setup';
import { LoginPage } from './pages/LoginPage';
import { ManagerHub } from './pages/ManagerHub';
import { ManagerOverview } from './pages/ManagerOverview';
import { TeamDashboard } from './pages/TeamDashboard';
import './App.css';

import { ImportConfiguration } from './pages/ImportConfiguration';
import { ImportSchema } from './pages/ImportSchema';
import { HealthScoreConfig } from './pages/HealthScoreConfig';
import { CorporateDashboard } from './pages/CorporateDashboard';
import { RegistroGlpiPage } from './pages/RegistroGlpiPage';

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <MonitorProvider>
        <Routes>
          {/* Public Routes */}
          <Route path="/" element={<Navigate to="/welcome" replace />} />
          <Route path="/welcome" element={<Welcome />} />
          <Route path="/setup" element={<Setup />} />
          <Route path="/login/:role" element={<LoginPage />} />

          {/* Protected Routes */}
          <Route path="/app/overview" element={
            <ProtectedRoute>
              <ManagerOverview />
            </ProtectedRoute>
          } />
          <Route path="/app/manager" element={
            <ProtectedRoute>
              <ManagerHub />
            </ProtectedRoute>
          } />
          <Route path="/app/team/:teamId" element={
            <ProtectedRoute>
              <TeamDashboard />
            </ProtectedRoute>
          } />
          <Route path="/app/team/:teamId/indicadores" element={
            <ProtectedRoute>
              <TeamDashboard />
            </ProtectedRoute>
          } />
          <Route path="/app/team/:teamId/monitoramento/registro-glpi" element={
            <ProtectedRoute>
              <RegistroGlpiPage />
            </ProtectedRoute>
          } />
          <Route path="/app/team/:teamId/monitoramento" element={
            <ProtectedRoute>
              <TeamDashboard />
            </ProtectedRoute>
          } />
          <Route path="/app/monitoramento" element={
            <ProtectedRoute>
              <TeamDashboard />
            </ProtectedRoute>
          } />
          <Route path="/app/team/:teamId/health-score" element={
            <ProtectedRoute>
              <TeamDashboard />
            </ProtectedRoute>
          } />
          <Route path="/app/team/:teamId/health-config" element={
            <ProtectedRoute>
              <HealthScoreConfig />
            </ProtectedRoute>
          } />
          <Route path="/app/team/:teamId/import" element={
            <ProtectedRoute>
              <ImportConfiguration />
            </ProtectedRoute>
          } />
          <Route path="/app/dashboard" element={
            <ProtectedRoute>
              <TeamDashboard />
            </ProtectedRoute>
          } />
          <Route path="/app/indicadores" element={
            <ProtectedRoute>
              <TeamDashboard />
            </ProtectedRoute>
          } />
          <Route path="/app/institucional" element={
            <ProtectedRoute>
              <CorporateDashboard />
            </ProtectedRoute>
          } />
          <Route path="/app/team/:teamId/institucional" element={
            <ProtectedRoute>
              <CorporateDashboard />
            </ProtectedRoute>
          } />
          <Route path="/app/import-schema" element={
            <ProtectedRoute>
              <ImportSchema />
            </ProtectedRoute>
          } />

          {/* Catch-all */}
          <Route path="*" element={<RootRedirect />} />
        </Routes>
        </MonitorProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
