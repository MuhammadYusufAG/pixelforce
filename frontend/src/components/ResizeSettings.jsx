export default function ResizeSettings({ value, onChange, disabled, pending, onApply }) {
  const set = patch => onChange({ ...value, ...patch });
  return <section className="settings-card resize-settings">
    <label className="resize-toggle"><input type="checkbox" checked={value.enabled} disabled={disabled} onChange={e => set({ enabled: e.target.checked })}/> Ubah ukuran foto</label>
    {value.enabled ? <>
      <div className="resize-presets">{[800, 1200, 1920].map(width => <button key={width} disabled={disabled} onClick={() => set({ width: String(width), height: '' })}>{width} px</button>)}</div>
      <div className="resize-fields"><label>Lebar (px)<input type="number" min="1" max="8192" step="1" value={value.width} placeholder="Otomatis" disabled={disabled} onChange={e => set({ width: e.target.value })}/></label><label>Tinggi (px)<input type="number" min="1" max="8192" step="1" value={value.height} placeholder="Otomatis" disabled={disabled} onChange={e => set({ height: e.target.value })}/></label></div>
      <p>Isi satu sisi, sisi lainnya otomatis. Jika keduanya diisi, foto muat dalam batas tersebut tanpa dipotong atau ditarik.</p>
      <label className="resize-toggle resize-enlarge"><input type="checkbox" checked={value.enlarge} disabled={disabled} onChange={e => set({ enlarge: e.target.checked })}/> Izinkan memperbesar foto kecil</label>
    </> : <p>Gunakan ukuran asli, atau atur ukuran semua foto sekaligus.</p>}
    {disabled && <p>Tunggu proses selesai untuk mengubah ukuran.</p>}
    {pending && <><p>Ukuran baru belum diterapkan. Proses ulang memakai foto asli tanpa upload ulang.</p><button className="button primary full" disabled={disabled} onClick={onApply}>Terapkan & konversi ulang</button></>}
  </section>;
}
