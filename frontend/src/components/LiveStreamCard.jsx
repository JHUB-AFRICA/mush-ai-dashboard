import React, { useState } from 'react';

export default function LiveStreamCard({ apiBase }) {
  const [state, setState] = useState('idle'); // idle | loading | playing | none | error
  const [stream, setStream] = useState(null);

  const watch = async () => {
    setState('loading');
    try {
      const res = await fetch(`${apiBase}/api/stream`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      if (!data.stream) return setState('none');
      setStream(data.stream);
      setState('playing');
    } catch {
      setState('error');
    }
  };

  return (
    <div className="card" style={{ marginBottom: 24 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div className="card-title">Live Camera (TP-Link VIGI)</div>
          <div className="card-sub" style={{ marginBottom: 0 }}>
            Starts only when you press Watch, which saves data. Expect a few seconds of delay.
          </div>
        </div>
        {state === 'playing' ? (
          <button className="btn btn-secondary" onClick={() => setState('idle')}>Stop</button>
        ) : (
          <button className="btn" onClick={watch} disabled={state === 'loading'}>
            {state === 'loading' ? 'Loading…' : 'Watch live'}
          </button>
        )}
      </div>

      {state === 'none' && <div className="card-sub" style={{ marginTop: 12 }}>The Pi has not published a stream yet. Check <code>journalctl -u vigi-tunnel</code>.</div>}
      {state === 'error' && <div className="card-sub" style={{ marginTop: 12 }}>Could not reach the backend.</div>}

      {state === 'playing' && (
        <iframe
          src={stream.url}
          title="Live camera"
          allow="autoplay; fullscreen"
          style={{ width: '100%', height: 420, border: 0, borderRadius: 12, marginTop: 14, background: '#2B2318' }}
        />
      )}
    </div>
  );
}
