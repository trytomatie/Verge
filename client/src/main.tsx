import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './theme.css';
import { initLang } from './ui.tsx';
import { initFont } from './fonts.tsx';
import { initUnits } from './units.tsx';

initLang();
initUnits();
initFont();
createRoot(document.getElementById('root')!).render(<App />);
