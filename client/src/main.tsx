import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './theme.css';
import { initLang } from './ui.tsx';
import { initFont } from './fonts.tsx';
import { initUnits } from './units.tsx';
import { StreamApp } from './stream/StreamView.tsx';

initLang();
initUnits();
initFont();
// /stream: the read-only page for OBS (client/src/stream/); everything else is the table
createRoot(document.getElementById('root')!).render(location.pathname === '/stream' ? <StreamApp /> : <App />);
