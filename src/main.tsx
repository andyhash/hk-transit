import { render } from 'preact';
import { mapSquares } from './map/store.ts';
import { App } from './ui/App.tsx';
import './ui/styles.css';

render(<App />, document.getElementById('app')!);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // On a first visit some of the map is here before the worker that is to keep it.
  navigator.serviceWorker.addEventListener('controllerchange', () => mapSquares.again());
  navigator.serviceWorker.register('./sw.js');
}
