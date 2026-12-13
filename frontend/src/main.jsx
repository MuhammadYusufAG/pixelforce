import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDown, ArrowDownToLine, ArrowRight, Check, CheckCheck, ChevronRight, FileImage, FolderPlus, ImagePlus, Layers3, LoaderCircle, Plus, RotateCcw, ShieldCheck, Sparkles, Trash2, X, Zap } from 'lucide-react';
import './styles.css';
import { api, CONNECTION_MESSAGE, resetMissingBatch, watchJob } from './services/api.js';
import { readBatch, rememberBatch, mergeBatchFiles } from './services/session.js';
import ResizeSettings from './components/ResizeSettings.jsx';
import { apiUrl } from './services/api-url.js';
import { downloadFiles } from './services/downloads.js';

const bytes = n => !n ? '0 KB' : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`;
const json = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
function resizePayload(resize) {
  if (!resize.enabled) return null;
  const dimensions = { width: resize.width === '' ? null : Number(resize.width), height: resize.height === '' ? null : Number(resize.height), enlarge: resize.enlarge };
  if ((!dimensions.width && !dimensions.height) || [dimensions.width, dimensions.height].some(n => n != null && (!Number.isInteger(n) || n < 1 || n > 8192))) throw new Error('Isi lebar atau tinggi dengan bilangan bulat 1–8192 px.');
  return dimensions;
}
function uploadFile(job, file, progress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest(); xhr.open('POST', apiUrl(`/jobs/${job}/files`)); xhr.timeout = 120000;
    xhr.upload.onprogress = e => e.lengthComputable && progress(Math.round(e.loaded / e.total * 100));
    xhr.onload = () => { try { const data = JSON.parse(xhr.responseText); xhr.status < 300 ? resolve(data) : reject(Object.assign(new Error(data.error), { status: xhr.status })); } catch { reject(new Error('Respons server tidak valid.')); } };
    xhr.onerror = () => reject(new Error('Upload terputus. Coba lagi.')); xhr.ontimeout = () => reject(new Error('Upload terlalu lama. Coba lagi.'));
    const body = new FormData(); body.append('image', file); xhr.send(body);
  });
}
async function readEntry(entry) {
  if (entry.isFile) return [await new Promise((ok, no) => entry.file(ok, no))];
  const reader = entry.createReader(); const files = [];
  while (true) { const entries = await new Promise((ok, no) => reader.readEntries(ok, no)); if (!entries.length) break; for (const child of entries) files.push(...await readEntry(child)); }
  return files;
}
function App() {
  const [items, setItems] = useState([]), [quality, setQuality] = useState(80), [job, setJob] = useState(() => readBatch(window.sessionStorage, window.location.href));
  const [downloading, setDownloading] = useState(false), [downloadProgress, setDownloadProgress] = useState({ current: 0, total: 0 });
  const downloadController = useRef(null);
  const [restoring, setRestoring] = useState(!!job);
  const [resize, setResize] = useState({ enabled: false, width: '', height: '', enlarge: false });
  const [removeBackground, setRemoveBackground] = useState(false);
  const [resizeDirty, setResizeDirty] = useState(false);
  const [uploading, setUploading] = useState(false), [message, setMessage] = useState(''), [drag, setDrag] = useState(false), [page, setPage] = useState(1), [filter, setFilter] = useState('all');
  const fileInput = useRef(), folderInput = useRef(), urls = useRef(new Set()), working = useRef(false);
  const generation = useRef(0);
  const restorePending = useRef(!!job);
  useEffect(() => () => downloadController.current?.abort(), []);
  function recoverMissingBatch() {
    downloadController.current?.abort();
    generation.current++;
    restorePending.current = false;
    setResizeDirty(false);
    working.current = false; setUploading(false); setRestoring(false); setJob(null);
    setItems(resetMissingBatch); setFilter('all');
    setMessage('Batch sebelumnya sudah tidak tersedia (server dimulai ulang atau batch kedaluwarsa). Gambar yang masih ada di antrean dapat dicoba lagi; pilih ulang gambar jika daftar kosong.');
  }
  const update = (id, value) => setItems(old => old.map(f => f.id === id ? { ...f, ...value } : f));
  useEffect(() => () => urls.current.forEach(url => URL.revokeObjectURL(url)), []);
  useEffect(() => { rememberBatch(job, window.sessionStorage, window.location, window.history); }, [job]);
  useEffect(() => { if (!job) setResizeDirty(false); }, [job]);
  useEffect(() => {
    if (!job) return;
    const token = generation.current;
    return watchJob(job, {
      onData: data => {
        if (token !== generation.current) return;
        setRestoring(false); setQuality(data.quality);
        if (restorePending.current) setRemoveBackground(!!data.removeBackground);
        if (restorePending.current) setResize(data.resize ? { enabled: true, width: data.resize.width == null ? '' : String(data.resize.width), height: data.resize.height == null ? '' : String(data.resize.height), enlarge: data.resize.enlarge } : { enabled: false, width: '', height: '', enlarge: false });
        const includeUnknown = restorePending.current; restorePending.current = false;
        setMessage(old => old === CONNECTION_MESSAGE ? '' : old);
        setItems(old => mergeBatchFiles(old, data, includeUnknown));
      },
      onMissing: () => { if (token === generation.current) recoverMissingBatch(); },
      onError: e => { if (token === generation.current) setMessage(e.message); },
    });
  }, [job]);
  const busy = downloading || restoring || uploading || items.some(f => ['uploading', 'queued', 'processing'].includes(f.status));
  const done = items.filter(f => f.status === 'done'), failed = items.filter(f => f.status === 'error');
  const pending = items.filter(f => f.status === 'ready');
  const before = done.reduce((s, f) => s + f.file.size, 0), after = done.reduce((s, f) => s + f.outputSize, 0);
  const savings = before ? Math.round((1 - after / before) * 100) : 0;
  const settled = done.length + failed.length, percent = items.length ? Math.round(settled / items.length * 100) : 0;
  function addFiles(files) {
    if (working.current || busy) return;
    const incoming = [], errors = [];
    for (const file of files) {
      if (!/\.(jpe?g|png|svg)$/i.test(file.name)) { errors.push(file.name); continue; }
      if (file.size > 25 * 1024 * 1024 || !file.size) { errors.push(file.name); continue; }
      const preview = URL.createObjectURL(file); urls.current.add(preview);
      incoming.push({ id: crypto.randomUUID(), file, preview, status: 'ready', uploadPercent: 0 });
    }
    setItems(old => [...old, ...incoming]);
    setMessage(errors.length ? `${errors.length} file dilewati. Gunakan JPG/PNG/SVG, tidak kosong, maksimal 25 MB per file.` : '');
  }
  async function onDrop(e) {
    e.preventDefault(); setDrag(false);
    const entries = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
    const files = [...e.dataTransfer.files];
    try { addFiles(entries.length ? (await Promise.all(entries.map(readEntry))).flat() : files); } catch { setMessage('Folder tidak dapat dibaca. Gunakan tombol Pilih Folder.'); }
  }
  async function run(selected = pending) {
    if (working.current || !selected.length) return;
    if (resizeDirty) { setMessage('Klik Terapkan & konversi ulang untuk menggunakan pengaturan baru terlebih dahulu.'); return; }
    working.current = true; setUploading(true); setMessage('');
    const token = generation.current;
    try {
      let id = job;
      if (!id) {
        const dimensions = resizePayload(resize);
        const created = await api('/jobs', json({ quality, resize: dimensions, removeBackground })); id = created.id; setJob(id);
      }
      let cursor = 0;
      await Promise.all(Array.from({ length: Math.min(3, selected.length) }, async () => {
        while (cursor < selected.length && token === generation.current) {
          const f = selected[cursor++];
          update(f.id, { status: 'uploading', error: null });
          try {
            if (f.remoteId) { const remote = await api(`/jobs/${id}/files/${f.remoteId}/retry`, { method: 'POST' }); if (token === generation.current) update(f.id, { status: remote.status }); }
            else { const remote = await uploadFile(id, f.file, p => { if (token === generation.current) update(f.id, { uploadPercent: p }); }); if (token === generation.current) update(f.id, { remoteId: remote.id, status: remote.status }); }
          } catch (e) {
            if (token !== generation.current) return;
            if (e.status === 404) { recoverMissingBatch(); return; }
            update(f.id, { status: 'error', error: e.message });
          }
        }
      }));
    } catch (e) { setMessage(e.message); }
    finally { if (token === generation.current) { setUploading(false); working.current = false; } }
  }
  async function handleDownloadAll() {
    if (busy || downloadController.current || !job || !done.length) return;
    const controller = new AbortController();
    const token = generation.current;
    downloadController.current = controller;
    setDownloading(true); setDownloadProgress({ current: 0, total: done.length }); setMessage('');
    try {
      const result = await downloadFiles(done.map(f => ({ name: f.outputName, url: apiUrl('/jobs/' + job + '/files/' + f.remoteId + '/download') })), {
        signal: controller.signal, onProgress: setDownloadProgress,
      });
      if (token === generation.current) setMessage(
        (result.cancelled ? 'Antrean unduhan dihentikan. ' : '') +
        result.started + ' permintaan unduhan dikirim ke browser. ' +
        (result.failed.length ? result.failed.length + ' file gagal diambil; coba tombol unduh pada file tersebut. ' : '') +
        'Periksa daftar unduhan browser. Jika diminta, izinkan download beberapa file.'
      );
    } catch (e) { if (token === generation.current) setMessage(e.message); }
    finally { downloadController.current = null; setDownloading(false); }
  }
  async function remove(f) {
    try { if (f.remoteId) await api(`/jobs/${job}/files/${f.remoteId}`, { method: 'DELETE' }); URL.revokeObjectURL(f.preview); urls.current.delete(f.preview); setItems(old => old.filter(i => i.id !== f.id)); }
    catch (e) { setMessage(e.message); }
  }
  async function applyResize() {
    if (busy || working.current || !job) return;
    working.current = true; setUploading(true); setMessage('');
    try {
      const data = await api(`/jobs/${job}/settings`, json({ resize: resizePayload(resize), removeBackground }));
      setItems(old => mergeBatchFiles(old, data, false)); setResizeDirty(false);
    } catch (e) { if (e.status === 404) recoverMissingBatch(); else setMessage(e.message); }
    finally { working.current = false; setUploading(false); }
  }
  async function clear() {
    try { if (job) await api(`/jobs/${job}`, { method: 'DELETE' }).catch(e => { if (e.status !== 404) throw e; }); generation.current++; setJob(null); urls.current.forEach(url => URL.revokeObjectURL(url)); urls.current.clear(); setItems([]); setMessage(''); setPage(1); }
    catch (e) { setMessage(e.message); }
  }
  const visible = items.filter(f => filter === 'all' || f.status === filter);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(visible.length / 50)));
  const labels = { ready: 'Siap dikonversi', uploading: 'Mengunggah', queued: 'Dalam antrean', processing: 'Mengonversi', done: 'Selesai', error: 'Gagal' };
  return <div className="app-shell">
    <aside className="sidebar">
      <a href="/" className="brand"><span className="brand-icon"><Layers3 size={23}/></span>PixelForge<span className="brand-dot">.</span></a>
      <div className="workspace-label">WORKSPACE</div>
      <div className="nav-active"><ImagePlus size={19}/> Image Converter <ChevronRight size={16}/></div>
      <div className="sidebar-note"><div className="note-icon"><Zap size={19}/></div><strong>Lebih ringan.<br/>Lebih banyak kemungkinan.</strong><p>Optimalkan gambar untuk website yang lebih cepat.</p><span>JPG / PNG / SVG <ArrowRight size={13}/> WEBP</span></div>
      <div className="sidebar-bottom"><span className="status-dot"/> Local workspace <span>v1.0</span></div>
    </aside>
    <div className="workspace">
      <header><div className="breadcrumb">Workspace <ChevronRight size={14}/> <span>Image Converter</span></div><span className="free-badge"><span className="status-dot"/> Free · No credits</span></header>
      <main>
        <div className="page-heading"><div><div className="eyebrow">SMALLER FILES. SAME BIG IDEAS.</div><h1>Bulk Image Converter<span>.</span></h1><p>Gambar lebih ringan, tanpa mengorbankan detail.</p></div><span className="format-badge"><FileImage size={18}/> Made for WebP</span></div>
        <div className="converter-grid">
          <section className="left-column">
            <div className={`upload-zone ${drag ? 'dragging' : ''} ${busy ? 'locked' : ''}`} onDragOver={e => { e.preventDefault(); if (!busy) setDrag(true); }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDrag(false); }} onDrop={onDrop}>
              <div className="upload-art"><div className="art-card back"><FileImage size={26}/></div><div className="art-card front"><ImagePlus size={32}/></div><span className="art-plus"><Plus size={14}/></span></div>
              <h2>{drag ? 'Lepaskan gambar di sini' : 'Tarik gambar Anda ke sini'}</h2><p>Jadikan satu gambar atau ratusan gambar lebih ringan.</p>
              <div className="upload-actions"><button className="button primary" disabled={busy} onClick={() => fileInput.current.click()}><Plus size={17}/> Pilih Gambar</button><button className="button secondary" disabled={busy} onClick={() => folderInput.current.click()}><FolderPlus size={17}/> Pilih Folder</button></div>
              <div className="upload-hint"><span>JPG</span><span>JPEG</span><span>PNG</span><span>SVG</span><i/> Maks. 25 MB / gambar</div>
              <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/svg+xml,.jpg,.jpeg,.png,.svg" multiple hidden onChange={e => { addFiles([...e.target.files]); e.target.value = ''; }}/>
              <input ref={folderInput} type="file" webkitdirectory="" multiple hidden onChange={e => { addFiles([...e.target.files]); e.target.value = ''; }}/>
            </div>
            {message && <div className="notice" role="alert">{message}<button aria-label="Tutup pesan" onClick={() => setMessage('')}><X size={16}/></button></div>}
            <div className="file-panel">
              <div className="panel-heading"><h2>Daftar gambar <span className="count">{items.length}</span></h2><button className="text-button" disabled={!items.length || busy} onClick={clear}><Trash2 size={14}/> Hapus semua</button></div>
              <div className="list-toolbar"><div className="tabs"><button className={filter === 'all' ? 'selected' : ''} onClick={() => { setFilter('all'); setPage(1); }}>Semua</button><button className={filter === 'done' ? 'selected' : ''} onClick={() => { setFilter('done'); setPage(1); }}>Selesai {done.length > 0 && <span>{done.length}</span>}</button><button className={filter === 'error' ? 'selected' : ''} onClick={() => { setFilter('error'); setPage(1); }}>Gagal {failed.length > 0 && <span>{failed.length}</span>}</button></div><span>{bytes(items.reduce((s, f) => s + f.file.size, 0))} total</span></div>
              {!visible.length ? <div className="empty-state"><div><FileImage size={26}/></div><h3>{items.length ? 'Belum ada gambar di kategori ini' : 'Ruang untuk gambar Anda'}</h3><p>{items.length ? 'Status gambar akan diperbarui secara otomatis.' : 'Tambahkan gambar untuk mulai membuatnya lebih ringan.'}</p></div> : <div className="file-list">{visible.slice((currentPage - 1) * 50, currentPage * 50).map(f => <div className="file-row" key={f.id}>
                {f.preview || f.status === 'done' ? <img key={f.status === 'done' ? f.remoteId : f.preview} className="thumbnail" src={f.status === 'done' ? apiUrl(`/jobs/${job}/files/${f.remoteId}/download`) : f.preview} alt="" loading="lazy" onError={e => { e.currentTarget.style.visibility = 'hidden'; }}/> : <FileImage className="thumbnail"/>}<div className="file-info"><strong title={f.status === 'done' ? f.outputName : f.file.name}>{f.status === 'done' ? f.outputName : f.file.name}</strong>{f.status === 'done' && <span>WebP · Sumber: {f.file.name}</span>}<span>{bytes(f.file.size)} {f.status === 'done' && <><ArrowRight size={11}/> <b>{bytes(f.outputSize)}</b></>}</span>{f.error && <small className="file-error">{f.error}</small>}</div>
                <div className={`file-status ${f.status}`}>{['uploading', 'queued', 'processing'].includes(f.status) ? <LoaderCircle className="spin" size={13}/> : f.status === 'done' ? <Check size={13}/> : null}<span>{labels[f.status]}{f.status === 'uploading' ? ` ${f.uploadPercent}%` : ''}</span>{f.status === 'done' && <small>{f.outputSize <= f.file.size ? `−${Math.round((1 - f.outputSize / f.file.size) * 100)}%` : `+${Math.round((f.outputSize / f.file.size - 1) * 100)}%`}</small>}</div>
                <div className="row-actions">{f.status === 'done' && <a aria-label={`Unduh ${f.outputName}`} title={`Unduh ${f.outputName}`} download={f.outputName} href={apiUrl(`/jobs/${job}/files/${f.remoteId}/download`)}><ArrowDownToLine size={16}/></a>}{f.status === 'error' && <button disabled={busy} aria-label={`Coba lagi ${f.file.name}`} onClick={() => run([f])}><RotateCcw size={16}/></button>}<button disabled={busy} aria-label={`Hapus ${f.file.name}`} onClick={() => remove(f)}><X size={16}/></button></div>
              </div>)}</div>}
              {visible.length > 50 && <div className="pagination"><button disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Sebelumnya</button><span>{currentPage} / {Math.ceil(visible.length / 50)}</span><button disabled={currentPage * 50 >= visible.length} onClick={() => setPage(currentPage + 1)}>Berikutnya</button></div>}
              <div className="list-footer"><ShieldCheck size={14}/> File diproses di server Anda sendiri, tanpa layanan pihak ketiga.</div>
            </div>
          </section>
          <aside className="settings-column">
            <ResizeSettings value={resize} onChange={value => { setResize(value); setResizeDirty(!!job); }} disabled={busy} pending={false} onApply={applyResize}/>
            <section className="settings-card resize-settings background-settings">
              <label className="resize-toggle"><input type="checkbox" checked={removeBackground} disabled={busy} onChange={e => { setRemoveBackground(e.target.checked); setResizeDirty(!!job); }}/> Hapus background foto</label>
              <p>AI memisahkan subjek foto dari latar. Hasil WebP memiliki background transparan. Pemrosesan ini membutuhkan waktu lebih lama.</p>
              {busy && !downloading && removeBackground && <p role="status">Memproses foto dengan AI di server Anda.</p>}
              {!!job && resizeDirty && <><p>Pengaturan baru belum diterapkan. Konversi ulang memakai foto asli tanpa upload ulang.</p><button className="button primary full" disabled={busy} onClick={applyResize}>Terapkan &amp; konversi ulang</button></>}
            </section>
            <section className="settings-card"><div className="section-title"><span className="step">01</span><h2>Pengaturan output</h2></div><label className="field-label">Format gambar</label><div className="format-select"><span className="webp-icon"><FileImage size={21}/></span><div><strong>WebP</strong><span>Ringan & siap untuk web</span></div><span className="format-check"><Check size={15}/></span></div><div className="quality-heading"><label htmlFor="quality">Kualitas gambar</label><output>{quality}<span>%</span></output></div><input id="quality" className="quality-range" type="range" min="40" max="100" value={quality} disabled={!!job || busy} onChange={e => setQuality(Number(e.target.value))} style={{ '--fill': `${(quality - 40) / 60 * 100}%` }}/><div className="range-labels"><span>Ukuran lebih kecil</span><span>Kualitas lebih tinggi</span></div><div className="quality-tip"><Sparkles size={16}/><p>{job ? 'Kualitas dikunci untuk batch ini. Hapus semua untuk memulai batch baru.' : '80% adalah titik awal yang pas untuk kualitas dan ukuran file.'}</p></div></section>
            <section className="progress-card"><div className="section-title"><span className="step">02</span><h2>Konversi & unduh</h2></div><div className="progress-label"><span>{downloading ? 'Menyiapkan unduhan?' : busy ? 'Sedang memproses…' : items.length && settled === items.length ? 'Batch selesai' : 'Siap saat Anda siap'}</span><strong>{settled}<span> / {items.length}</span></strong></div><div className="progress-track" role="progressbar" aria-label="Progress konversi" aria-valuenow={percent} aria-valuemin="0" aria-valuemax="100"><div style={{ width: `${percent}%` }}/></div><div className="progress-detail"><span>{failed.length ? `${failed.length} gagal · dapat dicoba lagi` : 'Konversi bertahap, tetap responsif'}</span><span>{percent}%</span></div><button className="button primary full" disabled={busy || resizeDirty || !pending.length} onClick={() => run()}>{busy ? <LoaderCircle className="spin" size={18}/> : <Zap size={18}/>} {downloading ? 'Menyiapkan unduhan' : busy ? 'Sedang mengonversi' : 'Convert All'}{!busy && <ArrowRight size={17}/>}</button><button className="button download full" disabled={!done.length || busy} onClick={handleDownloadAll}><ArrowDownToLine size={18}/> Download semua {done.length > 0 && <span>({done.length})</span>}</button>
              {downloading && <div className="download-status" role="status" aria-live="polite"><p>Menyiapkan file {downloadProgress.current} / {downloadProgress.total}</p><button className="text-button" onClick={() => downloadController.current?.abort()}>Hentikan antrean unduhan</button></div>}
              {done.length > 1 && <p className="download-hint">Jika diminta browser, izinkan download beberapa file.</p>}
              <a className={`button download full ${!done.length || busy ? 'disabled' : ''}`} href={done.length && !busy ? apiUrl(`/jobs/${job}/download`) : undefined} aria-disabled={!done.length || busy} onClick={e => { if (!done.length || busy) e.preventDefault(); }}><ArrowDownToLine size={18}/> Download ZIP {done.length > 0 && <span>({done.length})</span>}</a>{failed.length > 0 && <button className="text-button retry-all" disabled={busy} onClick={() => run(failed)}><RotateCcw size={14}/> Coba lagi semua yang gagal</button>}<p className="retention">File sementara dihapus setelah 1 jam tidak aktif.</p></section>
            <div className="savings-card"><span className="savings-icon"><ArrowDown size={20}/></span><div><span>{savings < 0 ? 'Ukuran bertambah' : 'Ruang yang dihemat'}</span><strong>{Math.abs(savings)}<small>%</small></strong><p>{done.length ? `${bytes(before)} → ${bytes(after)}` : 'Hasil kecil, perbedaan besar.'}</p></div><span className="savings-chart"><i/><i/><i/><i/><i/></span></div>
          </aside>
        </div>
        <footer><span>Dirancang untuk alur kerja yang lebih ringan.</span><div><CheckCheck size={14}/> Tanpa login <i/> Tanpa credit <i/> Self-hosted</div></footer>
      </main>
    </div>
  </div>;
}
createRoot(document.getElementById('root')).render(<App/>);
