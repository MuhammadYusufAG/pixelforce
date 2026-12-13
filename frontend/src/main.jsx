import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDown, ArrowDownToLine, ArrowRight, Check, CheckCheck, ChevronRight, FileImage, FolderPlus, ImagePlus, Layers3, LoaderCircle, Plus, RotateCcw, ShieldCheck, Sparkles, Trash2, X, Zap } from 'lucide-react';
import './styles.css';
import ResizeSettings from './components/ResizeSettings.jsx';
import { downloadFiles, saveDownload } from './services/downloads.js';
import { FORMATS, MAX_BYTES, buildZip, convertImage, outputNameFor } from './services/processor.js';

const bytes = n => !n ? '0 KB' : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`;
function resizePayload(resize) {
  if (!resize.enabled) return null;
  const dimensions = { width: resize.width === '' ? null : Number(resize.width), height: resize.height === '' ? null : Number(resize.height), enlarge: resize.enlarge };
  if ((!dimensions.width && !dimensions.height) || [dimensions.width, dimensions.height].some(n => n != null && (!Number.isInteger(n) || n < 1 || n > 8192))) throw new Error('Isi lebar atau tinggi dengan bilangan bulat 1–8192 px.');
  return dimensions;
}
async function readEntry(entry) {
  if (entry.isFile) return [await new Promise((ok, no) => entry.file(ok, no))];
  const reader = entry.createReader(); const files = [];
  while (true) { const entries = await new Promise((ok, no) => reader.readEntries(ok, no)); if (!entries.length) break; for (const child of entries) files.push(...await readEntry(child)); }
  return files;
}
function App() {
  const [items, setItems] = useState([]), [quality, setQuality] = useState(80), [format, setFormat] = useState('webp'), [colors, setColors] = useState(16);
  const [downloading, setDownloading] = useState(false), [downloadProgress, setDownloadProgress] = useState({ current: 0, total: 0 });
  const downloadController = useRef(null);
  const [resize, setResize] = useState({ enabled: false, width: '', height: '', enlarge: false });
  const [removeBackground, setRemoveBackground] = useState(false);
  const [resizeDirty, setResizeDirty] = useState(false);
  const [uploading, setUploading] = useState(false), [message, setMessage] = useState(''), [drag, setDrag] = useState(false), [page, setPage] = useState(1), [filter, setFilter] = useState('all');
  const fileInput = useRef(), folderInput = useRef(), urls = useRef(new Set()), working = useRef(false), names = useRef(new Set());
  const generation = useRef(0);
  useEffect(() => () => { downloadController.current?.abort(); urls.current.forEach(url => URL.revokeObjectURL(url)); }, []);
  const update = (id, value) => setItems(old => old.map(f => f.id === id ? { ...f, ...value } : f));
  const busy = downloading || uploading || items.some(f => ['queued', 'processing'].includes(f.status));
  const done = items.filter(f => f.status === 'done'), failed = items.filter(f => f.status === 'error');
  const pending = items.filter(f => f.status === 'ready');
  const processed = done.length + failed.length > 0;
  const job = processed;
  const before = done.reduce((s, f) => s + f.file.size, 0), after = done.reduce((s, f) => s + f.outputSize, 0);
  const savings = before ? Math.round((1 - after / before) * 100) : 0;
  const settled = done.length + failed.length, percent = items.length ? Math.round(settled / items.length * 100) : 0;
  // Results only live in this tab, so warn before they are thrown away.
  useEffect(() => {
    if (!done.length) return;
    const warn = e => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [done.length > 0]);
  const revoke = url => { if (url) { URL.revokeObjectURL(url); urls.current.delete(url); } };
  function addFiles(files) {
    if (working.current || busy) return;
    const incoming = [], errors = [];
    for (const file of files) {
      if (!/\.(jpe?g|png|webp|svg)$/i.test(file.name)) { errors.push(file.name); continue; }
      if (file.size > MAX_BYTES || !file.size) { errors.push(file.name); continue; }
      const preview = URL.createObjectURL(file); urls.current.add(preview);
      incoming.push({ id: crypto.randomUUID(), file, preview, status: 'ready' });
    }
    setItems(old => [...old, ...incoming]);
    setMessage(errors.length ? `${errors.length} file dilewati. Gunakan JPG/PNG/WebP/SVG, tidak kosong, maksimal 25 MB per file.` : '');
  }
  async function onDrop(e) {
    e.preventDefault(); setDrag(false);
    const entries = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
    const files = [...e.dataTransfer.files];
    try { addFiles(entries.length ? (await Promise.all(entries.map(readEntry))).flat() : files); } catch { setMessage('Folder tidak dapat dibaca. Gunakan tombol Pilih Folder.'); }
  }
  async function run(selected = pending, force = false) {
    if (working.current || !selected.length) return;
    if (resizeDirty && !force) { setMessage('Klik Terapkan & konversi ulang untuk menggunakan pengaturan baru terlebih dahulu.'); return; }
    let settings;
    try { settings = { format, quality, colors, resize: resizePayload(resize), removeBackground }; } catch (e) { setMessage(e.message); return; }
    working.current = true; setUploading(true); setMessage(''); setResizeDirty(false);
    const token = generation.current;
    const ids = new Set(selected.map(f => f.id));
    // Output names are assigned per run because the format (and so the extension) can change between runs.
    const outputNames = new Map();
    for (const f of selected) {
      if (f.outputName) names.current.delete(f.outputName.toLowerCase());
      outputNames.set(f.id, outputNameFor(f.file.name, names.current, FORMATS[settings.format].ext));
    }
    setItems(old => old.map(f => ids.has(f.id) ? { ...f, status: 'queued', error: null, stage: null, outputName: outputNames.get(f.id), outputFormat: settings.format } : f));
    let cursor = 0;
    // Background removal is memory heavy, so it runs one photo at a time.
    await Promise.all(Array.from({ length: Math.min(settings.removeBackground ? 1 : 2, selected.length) }, async () => {
      while (cursor < selected.length && token === generation.current) {
        const f = selected[cursor++];
        update(f.id, { status: 'processing' });
        try {
          const { blob } = await convertImage(f.file, settings, stage => { if (token === generation.current) update(f.id, { stage }); });
          if (token !== generation.current) return;
          const outputUrl = URL.createObjectURL(blob); urls.current.add(outputUrl);
          update(f.id, { status: 'done', outputBlob: blob, outputUrl, outputSize: blob.size, stage: null });
          revoke(f.outputUrl);
        } catch (e) {
          if (token !== generation.current) return;
          update(f.id, { status: 'error', error: e.userFacing ? e.message : 'Gambar rusak, terlalu besar, atau tidak dapat diproses browser.', stage: null });
        }
        await new Promise(r => setTimeout(r));
      }
    }));
    if (token === generation.current) { working.current = false; setUploading(false); }
  }
  async function handleDownloadAll() {
    if (busy || downloadController.current || !done.length) return;
    const controller = new AbortController();
    downloadController.current = controller;
    setDownloading(true); setDownloadProgress({ current: 0, total: done.length }); setMessage('');
    try {
      const result = await downloadFiles(done.map(f => ({ name: f.outputName, url: f.outputUrl })), { signal: controller.signal, onProgress: setDownloadProgress });
      setMessage(
        (result.cancelled ? 'Antrean unduhan dihentikan. ' : '') +
        result.started + ' permintaan unduhan dikirim ke browser. ' +
        (result.failed.length ? result.failed.length + ' file gagal diambil; coba tombol unduh pada file tersebut. ' : '') +
        'Periksa daftar unduhan browser. Jika diminta, izinkan download beberapa file.'
      );
    } catch (e) { setMessage(e.message); }
    finally { downloadController.current = null; setDownloading(false); }
  }
  async function handleZip(e) {
    e.preventDefault();
    if (busy || !done.length) return;
    setDownloading(true); setDownloadProgress({ current: done.length, total: done.length }); setMessage('');
    try { await saveDownload(await buildZip(done.map(f => ({ name: f.outputName, blob: f.outputBlob }))), `pixelforge-${format}.zip`); }
    catch { setMessage('ZIP gagal dibuat. Coba Download semua untuk mengunduh file satu per satu.'); }
    finally { setDownloading(false); }
  }
  function remove(f) {
    revoke(f.preview); revoke(f.outputUrl); if (f.outputName) names.current.delete(f.outputName.toLowerCase());
    setItems(old => old.filter(i => i.id !== f.id));
  }
  function applyResize() {
    if (busy || working.current || !processed) return;
    run(items, true);
  }
  function clear() {
    generation.current++; working.current = false; setUploading(false);
    urls.current.forEach(url => URL.revokeObjectURL(url)); urls.current.clear(); names.current.clear();
    setItems([]); setMessage(''); setPage(1); setResizeDirty(false);
  }
  const visible = items.filter(f => filter === 'all' || f.status === filter);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(visible.length / 50)));
  const labels = { ready: 'Siap dikonversi', queued: 'Dalam antrean', processing: 'Mengonversi', done: 'Selesai', error: 'Gagal' };
  return <div className="app-shell">
    <aside className="sidebar">
      <a href="/" className="brand"><span className="brand-icon"><Layers3 size={23}/></span>PixelForge<span className="brand-dot">.</span></a>
      <div className="workspace-label">WORKSPACE</div>
      <div className="nav-active"><ImagePlus size={19}/> Image Converter <ChevronRight size={16}/></div>
      <div className="sidebar-note"><div className="note-icon"><Zap size={19}/></div><strong>Lebih ringan.<br/>Lebih banyak kemungkinan.</strong><p>Optimalkan gambar untuk website yang lebih cepat.</p><span>JPG / PNG / WEBP / SVG <ArrowRight size={13}/> WEBP / GIF / SVG</span></div>
      <div className="sidebar-bottom"><span className="status-dot"/> Local workspace <span>v1.0</span></div>
    </aside>
    <div className="workspace">
      <header><div className="breadcrumb">Workspace <ChevronRight size={14}/> <span>Image Converter</span></div><span className="free-badge"><span className="status-dot"/> Free · No credits</span></header>
      <main>
        <div className="page-heading"><div><div className="eyebrow">SMALLER FILES. SAME BIG IDEAS.</div><h1>Bulk Image Converter<span>.</span></h1><p>Gambar lebih ringan, tanpa mengorbankan detail.</p></div><span className="format-badge"><FileImage size={18}/> WebP · GIF · SVG</span></div>
        <div className="converter-grid">
          <section className="left-column">
            <div className={`upload-zone ${drag ? 'dragging' : ''} ${busy ? 'locked' : ''}`} onDragOver={e => { e.preventDefault(); if (!busy) setDrag(true); }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDrag(false); }} onDrop={onDrop}>
              <div className="upload-art"><div className="art-card back"><FileImage size={26}/></div><div className="art-card front"><ImagePlus size={32}/></div><span className="art-plus"><Plus size={14}/></span></div>
              <h2>{drag ? 'Lepaskan gambar di sini' : 'Tarik gambar Anda ke sini'}</h2><p>Jadikan satu gambar atau ratusan gambar lebih ringan.</p>
              <div className="upload-actions"><button className="button primary" disabled={busy} onClick={() => fileInput.current.click()}><Plus size={17}/> Pilih Gambar</button><button className="button secondary" disabled={busy} onClick={() => folderInput.current.click()}><FolderPlus size={17}/> Pilih Folder</button></div>
              <div className="upload-hint"><span>JPG</span><span>JPEG</span><span>PNG</span><span>WEBP</span><span>SVG</span><i/> Maks. 25 MB / gambar</div>
              <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp,image/svg+xml,.jpg,.jpeg,.png,.webp,.svg" multiple hidden onChange={e => { addFiles([...e.target.files]); e.target.value = ''; }}/>
              <input ref={folderInput} type="file" webkitdirectory="" multiple hidden onChange={e => { addFiles([...e.target.files]); e.target.value = ''; }}/>
            </div>
            {message && <div className="notice" role="alert">{message}<button aria-label="Tutup pesan" onClick={() => setMessage('')}><X size={16}/></button></div>}
            <div className="file-panel">
              <div className="panel-heading"><h2>Daftar gambar <span className="count">{items.length}</span></h2><button className="text-button" disabled={!items.length || busy} onClick={clear}><Trash2 size={14}/> Hapus semua</button></div>
              <div className="list-toolbar"><div className="tabs"><button className={filter === 'all' ? 'selected' : ''} onClick={() => { setFilter('all'); setPage(1); }}>Semua</button><button className={filter === 'done' ? 'selected' : ''} onClick={() => { setFilter('done'); setPage(1); }}>Selesai {done.length > 0 && <span>{done.length}</span>}</button><button className={filter === 'error' ? 'selected' : ''} onClick={() => { setFilter('error'); setPage(1); }}>Gagal {failed.length > 0 && <span>{failed.length}</span>}</button></div><span>{bytes(items.reduce((s, f) => s + f.file.size, 0))} total</span></div>
              {!visible.length ? <div className="empty-state"><div><FileImage size={26}/></div><h3>{items.length ? 'Belum ada gambar di kategori ini' : 'Ruang untuk gambar Anda'}</h3><p>{items.length ? 'Status gambar akan diperbarui secara otomatis.' : 'Tambahkan gambar untuk mulai membuatnya lebih ringan.'}</p></div> : <div className="file-list">{visible.slice((currentPage - 1) * 50, currentPage * 50).map(f => <div className="file-row" key={f.id}>
                {f.preview || f.status === 'done' ? <img key={f.status === 'done' ? f.outputUrl : f.preview} className="thumbnail" src={f.status === 'done' ? f.outputUrl : f.preview} alt="" loading="lazy" onError={e => { e.currentTarget.style.visibility = 'hidden'; }}/> : <FileImage className="thumbnail"/>}<div className="file-info"><strong title={f.status === 'done' ? f.outputName : f.file.name}>{f.status === 'done' ? f.outputName : f.file.name}</strong>{f.status === 'done' && <span>{FORMATS[f.outputFormat]?.label} · Sumber: {f.file.name}</span>}<span>{bytes(f.file.size)} {f.status === 'done' && <><ArrowRight size={11}/> <b>{bytes(f.outputSize)}</b></>}</span>{f.error && <small className="file-error">{f.error}</small>}</div>
                <div className={`file-status ${f.status}`}>{['uploading', 'queued', 'processing'].includes(f.status) ? <LoaderCircle className="spin" size={13}/> : f.status === 'done' ? <Check size={13}/> : null}<span>{f.stage === 'model' ? 'Memproses AI' : labels[f.status]}</span>{f.status === 'done' && <small>{f.outputSize <= f.file.size ? `−${Math.round((1 - f.outputSize / f.file.size) * 100)}%` : `+${Math.round((f.outputSize / f.file.size - 1) * 100)}%`}</small>}</div>
                <div className="row-actions">{f.status === 'done' && <a aria-label={`Unduh ${f.outputName}`} title={`Unduh ${f.outputName}`} download={f.outputName} href={f.outputUrl}><ArrowDownToLine size={16}/></a>}{f.status === 'error' && <button disabled={busy} aria-label={`Coba lagi ${f.file.name}`} onClick={() => run([f])}><RotateCcw size={16}/></button>}<button disabled={busy} aria-label={`Hapus ${f.file.name}`} onClick={() => remove(f)}><X size={16}/></button></div>
              </div>)}</div>}
              {visible.length > 50 && <div className="pagination"><button disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Sebelumnya</button><span>{currentPage} / {Math.ceil(visible.length / 50)}</span><button disabled={currentPage * 50 >= visible.length} onClick={() => setPage(currentPage + 1)}>Berikutnya</button></div>}
              <div className="list-footer"><ShieldCheck size={14}/> File diproses langsung di browser Anda dan tidak pernah diunggah ke server.</div>
            </div>
          </section>
          <aside className="settings-column">
            <ResizeSettings value={resize} onChange={value => { setResize(value); setResizeDirty(!!job); }} disabled={busy} pending={false} onApply={applyResize}/>
            <section className="settings-card resize-settings background-settings">
              <label className="resize-toggle"><input type="checkbox" checked={removeBackground} disabled={busy} onChange={e => { setRemoveBackground(e.target.checked); setResizeDirty(!!job); }}/> Hapus background foto</label>
              <p>AI memisahkan subjek foto dari latar langsung di browser Anda. Hasil WebP memiliki background transparan. Pemakaian pertama mengunduh model AI (±40 MB), lalu tersimpan di cache browser.</p>
              {busy && !downloading && removeBackground && <p role="status">Memproses foto dengan AI di browser Anda. Proses ini bisa lebih lama di perangkat yang lambat.</p>}
              {!!job && resizeDirty && <><p>Pengaturan baru belum diterapkan. Konversi ulang memakai foto asli.</p><button className="button primary full" disabled={busy} onClick={applyResize}>Terapkan &amp; konversi ulang</button></>}
            </section>
            <section className="settings-card"><div className="section-title"><span className="step">01</span><h2>Pengaturan output</h2></div><label className="field-label">Format hasil</label><div className="format-options" role="radiogroup" aria-label="Format hasil">{Object.entries(FORMATS).map(([key, f]) => <button key={key} role="radio" aria-checked={format === key} className={format === key ? 'selected' : ''} disabled={busy} onClick={() => { setFormat(key); setResizeDirty(processed); }}>{f.label}{format === key && <Check size={14}/>}</button>)}</div>
              {format === 'webp' && <><div className="quality-heading"><label htmlFor="quality">Kualitas gambar</label><output>{quality}<span>%</span></output></div><input id="quality" className="quality-range" type="range" min="40" max="100" value={quality} disabled={busy} onChange={e => { setQuality(Number(e.target.value)); setResizeDirty(processed); }} style={{ '--fill': `${(quality - 40) / 60 * 100}%` }}/><div className="range-labels"><span>Ukuran lebih kecil</span><span>Kualitas lebih tinggi</span></div></>}
              {format === 'svg' && <><div className="quality-heading"><label htmlFor="colors">Jumlah warna</label><output>{colors}</output></div><input id="colors" className="quality-range" type="range" min="2" max="64" value={colors} disabled={busy} onChange={e => { setColors(Number(e.target.value)); setResizeDirty(processed); }} style={{ '--fill': `${(colors - 2) / 62 * 100}%` }}/><div className="range-labels"><span>Lebih sederhana</span><span>Lebih detail</span></div></>}
              <div className="quality-tip"><Sparkles size={16}/><p>{format === 'webp' ? '80% adalah titik awal yang pas untuk kualitas dan ukuran file.' : format === 'gif' ? 'GIF hanya punya 256 warna dan transparansi on/off, jadi foto bisa terlihat kasar dan file lebih besar dari WebP.' : 'SVG dibuat dengan melacak area warna (vektor). Cocok untuk logo dan ilustrasi; foto menjadi versi yang disederhanakan.'}</p></div></section>
            <section className="progress-card"><div className="section-title"><span className="step">02</span><h2>Konversi & unduh</h2></div><div className="progress-label"><span>{downloading ? 'Menyiapkan unduhan…' : busy ? 'Sedang memproses…' : items.length && settled === items.length ? 'Batch selesai' : 'Siap saat Anda siap'}</span><strong>{settled}<span> / {items.length}</span></strong></div><div className="progress-track" role="progressbar" aria-label="Progress konversi" aria-valuenow={percent} aria-valuemin="0" aria-valuemax="100"><div style={{ width: `${percent}%` }}/></div><div className="progress-detail"><span>{failed.length ? `${failed.length} gagal · dapat dicoba lagi` : 'Konversi bertahap, tetap responsif'}</span><span>{percent}%</span></div><button className="button primary full" disabled={busy || resizeDirty || !pending.length} onClick={() => run()}>{busy ? <LoaderCircle className="spin" size={18}/> : <Zap size={18}/>} {downloading ? 'Menyiapkan unduhan' : busy ? 'Sedang mengonversi' : 'Convert All'}{!busy && <ArrowRight size={17}/>}</button><button className="button download full" disabled={!done.length || busy} onClick={handleDownloadAll}><ArrowDownToLine size={18}/> Download semua {done.length > 0 && <span>({done.length})</span>}</button>
              {downloading && <div className="download-status" role="status" aria-live="polite"><p>Menyiapkan file {downloadProgress.current} / {downloadProgress.total}</p><button className="text-button" onClick={() => downloadController.current?.abort()}>Hentikan antrean unduhan</button></div>}
              {done.length > 1 && <p className="download-hint">Jika diminta browser, izinkan download beberapa file.</p>}
              <a className={`button download full ${!done.length || busy ? 'disabled' : ''}`} href="#" aria-disabled={!done.length || busy} onClick={handleZip}><ArrowDownToLine size={18}/> Download ZIP {done.length > 0 && <span>({done.length})</span>}</a>{failed.length > 0 && <button className="text-button retry-all" disabled={busy} onClick={() => run(failed)}><RotateCcw size={14}/> Coba lagi semua yang gagal</button>}<p className="retention">Hasil hanya tersimpan di tab ini. Memuat ulang atau menutup halaman akan menghapusnya.</p></section>
            <div className="savings-card"><span className="savings-icon"><ArrowDown size={20}/></span><div><span>{savings < 0 ? 'Ukuran bertambah' : 'Ruang yang dihemat'}</span><strong>{Math.abs(savings)}<small>%</small></strong><p>{done.length ? `${bytes(before)} → ${bytes(after)}` : 'Hasil kecil, perbedaan besar.'}</p></div><span className="savings-chart"><i/><i/><i/><i/><i/></span></div>
          </aside>
        </div>
        <footer><span>Dirancang untuk alur kerja yang lebih ringan.</span><div><CheckCheck size={14}/> Tanpa login <i/> Tanpa credit <i/> Tanpa upload</div></footer>
      </main>
    </div>
  </div>;
}
createRoot(document.getElementById('root')).render(<App/>);
