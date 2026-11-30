import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: unknown) {
    console.error('App-fout', error, info);
  }
  render() {
    if (this.state.error) {
      return (
        <div className="crash">
          <h1>Oeps, er ging iets mis</h1>
          <p>Je gegevens zijn veilig opgeslagen op dit apparaat.</p>
          <pre>{String(this.state.error?.message ?? this.state.error)}</pre>
          <button className="btn primary" onClick={() => location.reload()}>
            Opnieuw laden
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

window.addEventListener('unhandledrejection', (e) => console.warn('Onafgehandelde fout', e.reason));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
