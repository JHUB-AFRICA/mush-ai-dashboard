import React, { useEffect, useState } from 'react';
import LiveStreamCard from './LiveStreamCard';

export default function CameraGalleryView({ apiBase }) {
  const [captures, setCaptures] = useState([]);
  const [error, setError] = useState(null);

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch(`${apiBase}/api/captures`);
        const data = await res.json();
        if (!data.success) throw new Error(data.error);
        setCaptures(data.captures);
        setError(null);
      } catch (e) {
        setError(String(e.message || e));
      }
    };
    load();
    const id = setInterval(load, 5 * 60 * 1000);
    return () => clearInterval(id);
  }, [apiBase]);

  return (
    <div>
      <h3 style={{ fontFamily: 'Fraunces, serif', fontSize: 24, color: '#2B2318' }}>Cameras</h3>
      <p style={{ color: '#8A8270', fontSize: 13, marginBottom: 20 }}>Latest photos from the chamber.</p>
	
	<LiveStreamCard apiBase={apiBase} />
      {error && <div className="card">Could not load photos: {error}</div>}
      <div className="cap-grid">
        {captures.map((c) => (
          <a key={c.key} href={c.url} target="_blank" rel="noreferrer" className="cap-thumb">
            <img src={c.url} alt={c.cam} loading="lazy" />
            <span>{c.cam} · {new Date(c.takenAt).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })}</span>
          </a>
        ))}
      </div>
      {!error && captures.length === 0 && <div className="card-sub">No photos yet.</div>}
    </div>
  );
}
