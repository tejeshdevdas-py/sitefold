import { build, context } from 'esbuild'
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const dev = process.argv.includes('--serve')
// The native editor is a single file with no network or sibling read access.
// Build its registration worker into that document as a classic blob worker.
async function worker(name) {
  const result = await build({
    entryPoints: ['src/' + name + '.js'],
    loader: { '.wasm': 'binary' },
    format: 'iife',
    bundle: true,
    minify: true,
    target: 'es2022',
    write: false,
  })
  return JSON.stringify(result.outputFiles[0].text)
}
const options = {
  entryPoints: ['src/main.jsx'],
  bundle: true,
  jsx: 'automatic',
  format: 'iife',
  target: 'es2022',
  outfile: 'dist/sitefold.js',
  minify: !dev,
  legalComments: 'inline',
  loader: { '.woff2': 'dataurl', '.webp': 'dataurl' },
  define: {
    'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production'),
    __SITEFOLD_ALIGNMENT__: await worker('photoWorker'),
    __SITEFOLD_TRAINING__: await worker('splatWorker'),
    __SITEFOLD_REMOVAL__: await worker('removalWorker'),
  },
}
async function assemble() {
  const [template, js, css] = await Promise.all(
    ['index.html', 'dist/sitefold.js', 'dist/sitefold.css'].map((p) => readFile(p, 'utf8')),
  )
  const notices = await readFile('THIRD_PARTY.txt', 'utf8')
  const license = await readFile('LICENSE', 'utf8')
  const rev = createHash('sha256')
    .update(await readFile('public/sw.js'))
    .update(template)
    .update(css)
    .update(js)
    .update(notices)
    .digest('hex')
    .slice(0, 12)
  await Promise.all(['mark.svg', 'app.webmanifest'].map((p) => copyFile('public/' + p, 'dist/' + p)))
  const script = dev
    ? '<script src="./sitefold.js"></script>'
    : '<script type="module" src="./sitefold.js"></script>'
  const page = template
    .replace('<!--styles-->', '<link rel="stylesheet" href="./sitefold.css">')
    .replace('<!--app-->', script)
  await writeFile('dist/index.html', page)
  if (dev) return
  // Keep the downloadable document self-contained. Hosted builds can defer Three.js.
  const hosted = await build({
    ...options,
    format: 'esm',
    splitting: true,
    entryNames: 'sitefold',
    outfile: undefined,
    outdir: 'dist',
    write: false,
    chunkNames: '[name]-[hash]',
  })
  const assets = [
    './',
    './index.html',
    './mark.svg',
    './app.webmanifest',
    './THIRD_PARTY.txt',
    './LICENSE.txt',
  ]
  await writeFile('dist/LICENSE.txt', license)
  await writeFile('dist/THIRD_PARTY.txt', notices)
  for (const file of hosted.outputFiles) {
    if (file.path.endsWith('.css') && !file.path.endsWith('sitefold.css')) continue
    assets.push('./' + basename(file.path))
    await writeFile(file.path, file.contents)
  }
  const worker = (await readFile('public/sw.js', 'utf8'))
    .replace('BUILD_ID', rev)
    .replace('APP_ASSETS', JSON.stringify(assets))
  await writeFile('dist/sw.js', worker)
  const portable = template
    .replace('<!--styles-->', () => '<style>' + css + '</style>')
    .replace('<!--app-->', () => '<script>' + js.replace(/<\/script/gi, '<\\/script') + '</script>')
    .replace(/<link[^>]+(?:app\.webmanifest|mark\.svg)[^>]*>/g, '')
  await writeFile(
    'dist/Sitefold.html',
    portable + '\n<!--\n' + license + '\n' + notices.replaceAll('-->', '-- >') + '\n-->',
  )
}
await mkdir('dist', { recursive: true })
if (!dev) {
  await build(options)
  await assemble()
} else {
  const bundler = await context(options)
  await bundler.rebuild()
  await assemble()
  await bundler.watch()
  const server = await bundler.serve({ servedir: 'dist', host: '127.0.0.1', port: 5173 })
  console.log('Sitefold on http://127.0.0.1:' + server.port)
}
