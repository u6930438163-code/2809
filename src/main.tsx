import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {installOperatorFetchInterceptor} from './lib/authClient.ts';

installOperatorFetchInterceptor();

createRoot(document.getElementById('root')!).render(<App />);
