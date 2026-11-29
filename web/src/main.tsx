import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import App from './App';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/site.css';
import './styles/app.css';

createRoot(document.getElementById('root')!).render(<BrowserRouter><App /></BrowserRouter>);
