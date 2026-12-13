import sharp from 'sharp';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import pLimit from 'p-limit';

// Serialize inference across all batches to bound model working memory.
const inference = pLimit(1);
const require = createRequire(import.meta.url);
export function removePhotoBackground(png) {
  return inference(async () => {
    const { removeBackground } = await import('@imgly/background-removal-node');
    const assets = path.dirname(require.resolve('@imgly/background-removal-node')) + path.sep;
    const result = await removeBackground(new Blob([png], { type: 'image/png' }), {
      publicPath: pathToFileURL(assets).href,
      model: 'small',
      output: { format: 'image/png' },
    });
    // Preserve any transparency already present in the uploaded PNG.
    return sharp(Buffer.from(await result.arrayBuffer()))
      .composite([{ input: png, blend: 'dest-in' }]).png().toBuffer();
  });
}
