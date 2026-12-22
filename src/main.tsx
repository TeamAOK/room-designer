import './index.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'sonner';
import App from './App';
import { TooltipProvider } from './components/ui/tooltip';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider delayDuration={300}>
      <BrowserRouter>
        <App />
        <Toaster position="bottom-right" offset={52} richColors style={{ zIndex: 100 }} />
      </BrowserRouter>
    </TooltipProvider>
  </StrictMode>
);
