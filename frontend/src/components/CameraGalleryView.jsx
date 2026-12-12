import React, { useEffect, useState } from 'react';
import LiveStreamCard from './LiveStreamCard';
import CameraFolder from './CameraFolder';

const when = (iso) => new Date(iso).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' });

export default function CameraGalleryView({ apiBase }) {
  const [cams, setCams] = useState([]);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch(`${apiBase}/api/cameras`);
        const data = await res.json();
        if (!data.success) throw new Error(data.error || 'request failed');
        if (alive) { setCams(data.cameras); setError(null); }
      } catch (e) {
        if (alive) setError(String(e.message || e));
      }
    };
    load();
    const id = setInterval(load, 15000);
    return () => { alive = false; clearInterval(id); };
  }, [apiBase]);

  if (open) return <CameraFolder apiBase={apiBase} cam={open} onBack={() => setOpen(null)} />;

  return (
    <div>
      <h3 style={{ fontFamily: 'Fraunces, serif', fontSize: 24, color: '#2B2318' }}>Cameras</h3>
      <p style={{ color: '#8A8270', fontSize: 13, marginBottom: 20 }}>Live view of the chamber, and a folder for each camera.</p>

      <LiveStreamCard apiBase={apiBase} />

      <h4 style={{ margin: '28px 0 12px', color: '#2B2318' }}>Camera folders</h4>
      {error && <div className="card">Could not load cameras: {error}</div>}
      {!error && cams.length === 0 && <div className="card-sub">No cameras yet. A folder appears when a camera sends its first photo.</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 16 }}>
        {cams.map((c) => (
          <button key={c.cam} onClick={() => setOpen(c.cam)} className="card"
            style={{ textAlign: 'left', cursor: 'pointer', border: 'none', padding: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <b style={{ fontSize: 16 }}>📁 {c.cam}</b>
              <span style={{ fontSize: 12, color: c.online ? '#2e7d32' : '#9a9a9a' }}>● {c.online ? 'Online' : 'Offline'}</span>
            </div>
            {c.latest
              ? <img src={c.latest.url} alt={c.cam} loading="lazy" style={{ width: '100%', borderRadius: 8, margin: '10px 0 6px' }} />
              : <div style={{ height: 110, background: '#eee', borderRadius: 8, margin: '10px 0 6px' }} />}
            <div style={{ fontSize: 12, color: '#8A8270' }}>
              {c.count} photos (7 days){c.node ? ` · ${c.node}` : ''}
              {c.latest && <><br />Last: {when(c.latest.takenAt)}</>}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
