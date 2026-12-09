import { useState } from 'react';

const box = {
  maxWidth: 640, margin: '64px auto', padding: 24, fontFamily: 'system-ui, sans-serif',
  color: '#13232B', lineHeight: 1.6,
};

export default function App() {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);

  async function check() {
    setBusy(true);
    try {
      const res = await fetch('/api/health?ping=1');
      setStatus(await res.json());
    } catch (e) {
      setStatus({ error: String(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={box}>
      <h1 style={{ margin: 0 }}>HealthBridge <span style={{ color: '#0F766E' }}>AI</span></h1>
      <p>Setup check. The prototype will replace this page.</p>
      <button onClick={check} disabled={busy}
        style={{ padding: '10px 16px', borderRadius: 8, border: 0, background: '#0F766E', color: '#fff', fontSize: 15 }}>
        {busy ? 'Checking…' : 'Check server and Groq key'}
      </button>
      {status && (
        <pre style={{ background: '#F4F6F5', padding: 12, borderRadius: 8, marginTop: 16, whiteSpace: 'pre-wrap' }}>
          {JSON.stringify(status, null, 2)}
        </pre>
      )}
    </main>
  );
}
