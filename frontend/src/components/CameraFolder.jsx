import React, { useCallback, useEffect, useRef, useState } from 'react';

const MODES = [['', 'All'], ['manual', 'Manual'], ['auto', 'Auto'], ['boot', 'Boot']];
const time = (iso) => new Date(iso).toLocaleTimeString('en-KE', { timeZone: 'Africa/Nairobi' });

const btn = (primary) => ({
  padding: '10px 16px', borderRadius: 8, cursor: 'pointer', fontSize: 14,
  border: primary ? 'none' : '1px solid #cfc8b8',
  background: primary ? '#2B2318' : 'transparent', color: primary ? '#fff' : '#2B2318',
});

export default function CameraFolder({ apiBase, cam, onBack }) {
  const [tab, setTab] = useState('controls');
  const [state, setState] = useState(null);
  const [photos, setPhotos] = useState([]);
  const [videos, setVideos] = useState([]);
  const [mode, setMode] = useState('');
  const [liveUrl, setLiveUrl] = useState(null);
  const [liveOn, setLiveOn] = useState(false);
  const [note, setNote] = useState('');
  const timers = useRef([]);

  const base = `${apiBase}/api/cameras/${cam}`;

  const loadPhotos = useCallback(async () => {
    try {
      const q = mode ? `&mode=${mode}` : '';
      const res = await fetch(`${base}/photos?days=3${q}`);
      const data = await res.json();
      if (data.success) setPhotos(data.photos);
    } catch { /* keep old photos */ }
  }, [base, mode]);

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const res = await fetch(`${base}/state`);
        const data = await res.json();
        if (alive && data.success) setState(data);
      } catch { /* ignore */ }
    };
    poll();
    const id = setInterval(poll, 3000);
    fetch(`${base}/live`).then((r) => r.json()).then((d) => alive && setLiveUrl(d.url)).catch(() => {});
    return () => { alive = false; clearInterval(id); timers.current.forEach(clearTimeout); };
  }, [base]);

  useEffect(() => { loadPhotos(); }, [loadPhotos]);

  const loadVideos = useCallback(async () => {
    try {
      const res = await fetch(`${base}/videos?days=7`);
      const data = await res.json();
      if (data.success) setVideos(data.videos);
    } catch { /* keep old videos */ }
  }, [base]);

  useEffect(() => { loadVideos(); }, [loadVideos]);

  const send = async (action) => {
    try {
      const res = await fetch(`${base}/command`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'failed');
      if (action === 'snap') {
        setNote('Photo ordered. It should appear in the Photos tab in about 10 seconds.');
        [6000, 12000, 20000, 30000].forEach((ms) => timers.current.push(setTimeout(loadPhotos, ms)));
      } else if (action === 'record') {
        setNote('Recording 30 seconds. The clip shows up in the Videos tab after about a minute.');
        [40000, 55000, 75000, 100000].forEach((ms) => timers.current.push(setTimeout(loadVideos, ms)));
      } else if (action === 'stream') {
        setNote('Starting live view. The picture can take a few seconds to appear.');
        setLiveOn(true);
        timers.current.push(setTimeout(() => setLiveOn(false), 5 * 60 * 1000)); // Pi stops after 5 min
      } else {
        setNote('Live view stopped.');
        setLiveOn(false);
      }
    } catch (e) {
      setNote(`Could not send the order: ${e.message || e}`);
    }
  };

  // group photos by day
  const days = photos.reduce((acc, p) => { (acc[p.date] = acc[p.date] || []).push(p); return acc; }, {});
  const online = state?.online;

  return (
    <div>
      <button onClick={onBack} style={{ ...btn(false), marginBottom: 12 }}>← All cameras</button>
      <h3 style={{ fontFamily: 'Fraunces, serif', fontSize: 24, color: '#2B2318' }}>
        📁 {cam} <span style={{ fontSize: 13, color: online ? '#2e7d32' : '#9a9a9a' }}>● {online ? 'Online' : 'Offline'}</span>
      </h3>

      <div style={{ display: 'flex', gap: 8, margin: '14px 0' }}>
        <button style={btn(tab === 'controls')} onClick={() => setTab('controls')}>Controls</button>
        <button style={btn(tab === 'photos')} onClick={() => setTab('photos')}>Photos</button>
        <button style={btn(tab === 'videos')} onClick={() => setTab('videos')}>Videos</button>
      </div>

      {tab === 'controls' && (
        <div className="card">
          {!online && <div style={{ color: '#b26a00', marginBottom: 10, fontSize: 13 }}>
            This camera looks offline. Orders wait up to 2 minutes for it to come back.</div>}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button style={btn(true)} onClick={() => send('snap')}>📸 Take photo now</button>
            <button style={btn(true)} onClick={() => send('stream')}>▶ Start live</button>
            <button style={btn(true)} onClick={() => send('record')}>⏺ Record 30 s</button>
            <button style={btn(false)} onClick={() => send('stop')}>■ Stop live</button>
          </div>
          {note && <p style={{ fontSize: 13, color: '#8A8270', marginTop: 12 }}>{note}</p>}
          {state?.pending > 0 && <p style={{ fontSize: 12, color: '#8A8270' }}>Waiting for the Pi to pick up your order…</p>}

          {liveOn && (liveUrl
            ? <img src={liveUrl} alt={`${cam} live`} style={{ width: '100%', maxWidth: 720, borderRadius: 8, marginTop: 14 }} />
            : <p style={{ fontSize: 13, color: '#b26a00' }}>The live link isn't set yet (one-time Pi setup).</p>)}
        </div>
      )}

      {tab === 'videos' && (
        <div>
          {videos.length === 0 && <div className="card-sub">No videos yet. Use “Record 30 s” in Controls.</div>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
            {videos.map((v) => (
              <div key={v.key} className="card" style={{ padding: 10 }}>
                <video src={v.url} controls preload="metadata" style={{ width: '100%', borderRadius: 8 }} />
                <div style={{ fontSize: 12, color: '#8A8270', marginTop: 6 }}>{v.date} · {time(v.takenAt)}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'photos' && (
        <div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
            {MODES.map(([val, label]) => (
              <button key={label} style={btn(mode === val)} onClick={() => setMode(val)}>{label}</button>
            ))}
          </div>
          {photos.length === 0 && <div className="card-sub">No photos in the last 3 days.</div>}
          {Object.entries(days).map(([date, list]) => (
            <div key={date} style={{ marginBottom: 20 }}>
              <h4 style={{ color: '#2B2318', margin: '8px 0' }}>{date}</h4>
              <div className="cap-grid">
                {list.map((p) => (
                  <a key={p.key} href={p.url} target="_blank" rel="noreferrer" className="cap-thumb">
                    <img src={p.url} alt={cam} loading="lazy" />
                    <span>{p.mode} · {time(p.takenAt)}</span>
                  </a>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
