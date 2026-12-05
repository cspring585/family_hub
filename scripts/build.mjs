import { cp, mkdir, rm } from 'node:fs/promises';

const rootFiles = ['index.html', 'manifest.json', 'sw.js', 'icon.svg', 'icon-192.png', 'icon-512.png', 'CNAME'];
await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
for (const file of rootFiles) {
  try { await cp(file, `dist/${file}`); } catch (error) { if (error.code !== 'ENOENT') throw error; }
}
await cp('src', 'dist/src', { recursive: true });
console.log('Static app built in dist/.');
