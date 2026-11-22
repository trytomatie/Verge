import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './theme.css';
import { initLang } from './ui.tsx';

initLang();
createRoot(document.getElementById('root')!).render(<App />);
