import '@oldface/utils/authFetch';   // sesión en las peticiones a OldFace (antes que cualquier otra cosa)
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import '@oldface/index.css';

if (window.Capacitor?.isNativePlatform?.()) document.documentElement.classList.add('cap-native');
ReactDOM.createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);
