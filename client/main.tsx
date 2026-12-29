import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/poppins/latin-500.css';
import '@fontsource/poppins/latin-600.css';
import '@fontsource/poppins/latin-800.css';
import '@fontsource/poppins/latin-900.css';
import '@fontsource/poppins/latin-800-italic.css';
import '@fontsource/poppins/latin-900-italic.css';
import '@fontsource/roboto-slab/latin-900.css';
import '@fontsource/playfair-display/latin-800.css';
import '@fontsource/playfair-display/latin-700-italic.css';
import './src/styles.css';
import './src/game.css';
import './src/platform.css';
import { App } from './src/App';
import { boot, getState } from './src/store';
import { atTable21 } from './src/bj21Session';
import { startTelemetry } from './src/telemetry';
import { installPressSounds } from './src/sound';

boot();
startTelemetry(() => {
  const { identity, room } = getState();
  const doing = room ? (room.phase === 'lobby' || room.phase === 'rematch' ? 'menu' : 'uk7') : atTable21() ? 'bj21' : 'menu';
  return { identity, doing };
});
installPressSounds();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
