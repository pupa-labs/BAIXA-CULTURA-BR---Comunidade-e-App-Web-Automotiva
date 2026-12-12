import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { AuthProvider } from './contexts/AuthContext';
import { ArenaPage } from './pages/ArenaPage';
import { AuthPage } from './pages/AuthPage';
import { BaixaControlPage } from './pages/BaixaControlPage';
import { ClubsPage } from './pages/ClubsPage';
import { DownloadAppPage } from './pages/DownloadAppPage';
import { EventsPage } from './pages/EventsPage';
import { FeedPage } from './pages/FeedPage';
import { GaragePage } from './pages/GaragePage';
import { MarketplacePage } from './pages/MarketplacePage';
import { ProfilePage } from './pages/ProfilePage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
    },
  },
});

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/" element={<FeedPage />} />
              <Route path="/perfil" element={<ProfilePage />} />
              <Route path="/garagem" element={<GaragePage />} />
              <Route path="/marketplace" element={<MarketplacePage />} />
              <Route path="/arena" element={<ArenaPage />} />
              <Route path="/eventos" element={<EventsPage />} />
              <Route path="/clubes" element={<ClubsPage />} />
              <Route path="/baixar-aplicativo" element={<DownloadAppPage />} />
              <Route path="/entrar" element={<AuthPage />} />
              <Route path="/baixa-control" element={<BaixaControlPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
