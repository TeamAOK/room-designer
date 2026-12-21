import { Route, Routes } from 'react-router-dom';
import { AppLayout } from './components/AppLayout';
import { AgentPage } from './pages/AgentPage';
import { CatalogPage } from './pages/CatalogPage';
import { DashboardPage } from './pages/DashboardPage';
import { RoomsPage } from './pages/RoomsPage';
import { SavedRoomsPage } from './pages/SavedRoomsPage';
import { StudioPage } from './pages/StudioPage';
import { WalkPage } from './pages/WalkPage';
import { YamlPage } from './pages/YamlPage';

export default function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/rooms" element={<RoomsPage />} />
        <Route path="/studio" element={<StudioPage />} />
        <Route path="/studio/:presetId" element={<StudioPage />} />
        <Route path="/walk" element={<WalkPage />} />
        <Route path="/catalog" element={<CatalogPage />} />
        <Route path="/saved" element={<SavedRoomsPage />} />
        <Route path="/yaml" element={<YamlPage />} />
        <Route path="/agent" element={<AgentPage />} />
      </Route>
    </Routes>
  );
}
