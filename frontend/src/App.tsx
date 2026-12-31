import { Navigate, Route, Routes } from 'react-router-dom';

import AppLayout from './components/AppLayout';
import { RequireAuth } from './components/AuthProvider';
import CapturePage from './pages/CapturePage';
import DashboardPage from './pages/DashboardPage';
import DensityComparePage from './pages/DensityComparePage';
import DetectionPage from './pages/DetectionPage';
import LodgingPage from './pages/LodgingPage';
import LoginPage from './pages/LoginPage';
import PlotsPage from './pages/PlotsPage';
import SeedlingPage from './pages/SeedlingPage';
import SettingsPage from './pages/SettingsPage';
import TrendPage from './pages/TrendPage';
import YieldPage from './pages/YieldPage';

export default function App() {
  return (
    <Routes>
      <Route path="login" element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="plots" element={<PlotsPage />} />
        <Route path="capture" element={<CapturePage />} />
        <Route path="detection" element={<DetectionPage />} />
        <Route path="density-compare" element={<DensityComparePage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="yield" element={<YieldPage />} />
        {/* 已降级模块：入口从导航撤下，路由保留（入口隐藏不等于删代码） */}
        <Route path="seedling" element={<SeedlingPage />} />
        <Route path="trend" element={<TrendPage />} />
        <Route path="lodging" element={<LodgingPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
