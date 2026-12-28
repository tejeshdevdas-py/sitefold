import { spawnSync } from 'node:child_process'
import { chmodSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const compiler = process.env.ZIG || 'zig'
const args = [
  'c++',
  '-target',
  'wasm32-freestanding',
  '-std=c++17',
  '-O3',
  '-s',
  '-nostdlib',
  '-fno-exceptions',
  '-fno-rtti',
  '-ffreestanding',
  '-fno-builtin',
  '-Wl,--no-entry',
  '-Wl,--export=__heap_base',
  '-Wl,--export=sf_frame',
  '-Wl,--export=sf_workspace',
  '-Wl,--export=sf_adam',
  '-Wl,--export-memory',
  '-o',
  'src/gaussian.wasm',
  'training/gaussian.cpp',
]
const result = spawnSync(compiler, args, { stdio: 'inherit' })
if (result.error) throw result.error
if (result.status === 0 && process.platform !== 'win32') chmodSync('src/gaussian.wasm', 0o644)
process.exitCode = result.status ?? 1
