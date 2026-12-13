// Fetch one result at a time so memory stays bounded even for large batches.
// Blob URLs also preserve filenames when the API is hosted on another origin.
export async function saveDownload(blob, name, signal) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  try {
    signal?.throwIfAborted();
    link.href = url; link.download = name; link.hidden = true;
    document.body.appendChild(link); link.click();
    // Give the browser time to consume the URL before releasing this file.
    await new Promise(resolve => setTimeout(resolve, 1000));
  } finally {
    link.remove(); URL.revokeObjectURL(url);
  }
}

export async function downloadFiles(files, { signal, onProgress = () => {}, fetchImpl = fetch, save = saveDownload } = {}) {
  let started = 0;
  const failed = [];
  for (const [index, file] of files.entries()) {
    if (signal?.aborted) break;
    onProgress({ current: index + 1, total: files.length });
    try {
      const response = await fetchImpl(file.url, { signal });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const blob = await response.blob();
      signal?.throwIfAborted();
      await save(blob, file.name, signal);
      started++;
    } catch (error) {
      if (signal?.aborted) break;
      failed.push({ ...file, error: error.message });
    }
  }
  return { started, failed, cancelled: !!signal?.aborted };
}
