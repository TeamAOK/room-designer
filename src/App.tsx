import { Route, Routes } from 'react-router-dom';
import { AppLayout } from './components/AppLayout';
import { AgentPage } from './pages/AgentPage';
import { CatalogPage } from './pages/CatalogPage';
import { ImmersivePage } from './pages/ImmersivePage';
import { RoomsPage } from './pages/RoomsPage';
import { SavedRoomsPage } from './pages/SavedRoomsPage';
import { StudioPage } from './pages/StudioPage';
import { YamlPage } from './pages/YamlPage';
import { TourPage } from './tour/TourPage';

export default function App() {
  return (
    <Routes>
      <Route path="/rooms/:roomSlug" element={<TourPage />} />
      <Route element={<AppLayout />}>
        <Route path="/" element={<RoomsPage />} />
        <Route path="/rooms" element={<RoomsPage />} />
        <Route path="/studio" element={<StudioPage />} />
        <Route path="/studio/:presetId" element={<StudioPage />} />
        <Route path="/walk" element={<ImmersivePage />} />
        <Route path="/immersive" element={<ImmersivePage />} />
        <Route path="/immersive/:roomSlug" element={<ImmersivePage />} />
        <Route path="/catalog" element={<CatalogPage />} />
        <Route path="/saved" element={<SavedRoomsPage />} />
        <Route path="/yaml" element={<YamlPage />} />
        <Route path="/agent" element={<AgentPage />} />
      </Route>
    </Routes>
  );
}
