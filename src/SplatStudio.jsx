import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Box, Camera, Cpu, Pause, Play, RotateCcw, Shield } from 'lucide-react'
import { presets } from './splatTraining.js'
import { checkpoint, hasTrainingArchive, trainingInput, trainingKey } from './trainingInputs.js'
import './splatStudio.css'

function Preview({ sample, pixels, label }) {
  const ref = useRef()
  useEffect(() => {
    if (!sample) return
    const { width, height } = sample
    ref.current
      .getContext('2d')
      .putImageData(new ImageData(new Uint8ClampedArray(sample[pixels]), width, height), 0, 0)
  }, [sample, pixels])
  return (
    <figure>
      {sample ? (
        <canvas ref={ref} aria-label={label} width={sample.width} height={sample.height} />
      ) : pixels === 'target' ? (
        <Camera size={32} />
      ) : (
        <Box size={32} />
      )}
      <figcaption>{label}</figcaption>
    </figure>
  )
}

function TrainingRun({ mesh, atlas, source, preset, file, open, lock }) {
  const [status, setStatus] = useState('loading')
  const [stats, setStats] = useState(null)
  const [sample, setSample] = useState(null)
  const [cloud, setCloud] = useState(null)
  const [error, setError] = useState('')
  const [warning, setWarning] = useState('')
  const [saved, setSaved] = useState(null)
  const ref = useRef({})
  const budget = presets[preset]
  const running = ['preparing', 'training', 'pausing', 'saving'].includes(status)
  const example = source === 'example'

  useEffect(() => {
    const run = { alive: true, saves: Promise.resolve() }
    ref.current = run
    setStatus('loading')
    setSaved(null)
    setStats(null)
    setSample(null)
    setCloud(null)
    setError('')
    setWarning('')
    const pause = () => {
      if (document.hidden && run.worker) run.worker.postMessage({ type: 'pause' })
    }
    document.addEventListener('visibilitychange', pause)
    async function load() {
      if (source === 'file' && !file) return setStatus('missing')
      try {
        run.key = await trainingKey(source, mesh, file, preset)
        try {
          const value = await checkpoint(run.key, 'get')
          if (!run.alive) return
          if (value) {
            run.resume = value
            const { step, steps, count, splits, pruned } = value
            setStats({ step, steps, count, splits, pruned })
            setSaved(value.step)
          }
        } catch {
          if (run.alive)
            setWarning(
              'Storage unavailable. Keep this panel open and export the result before leaving.',
            )
        }
        if (run.alive) setStatus('ready')
      } catch (e) {
        if (run.alive) {
          setError(e.message)
          setStatus('missing')
        }
      }
    }
    load()
    return () => {
      run.alive = false
      run.worker?.terminate()
      document.removeEventListener('visibilitychange', pause)
    }
  }, [mesh, source, preset, file])

  function fail(run, problem) {
    if (!run.alive) return
    run.worker?.terminate()
    run.worker = null
    setError(problem || 'Training stopped. Try the Compact setting.')
    setStatus('ready')
    lock(false)
  }

  async function start() {
    const run = ref.current
    lock(true)
    setStatus('preparing')
    setCloud(null)
    setError('')
    try {
      const input = example ? null : await trainingInput(source, mesh, file, preset, atlas)
      if (!run.alive) return
      const url = URL.createObjectURL(new Blob([__SITEFOLD_TRAINING__], { type: 'text/javascript' }))
      let worker
      try {
        worker = run.worker = new Worker(url)
      } finally {
        URL.revokeObjectURL(url)
      }
      worker.onerror = () =>
        fail(run, 'The local training worker stopped. Try Compact or close other apps.')
      worker.onmessage = async ({ data }) => {
        if (!run.alive || worker !== run.worker) return
        switch (data.type) {
          case 'frame': {
            try {
              const image = await input.frame(data.index)
              if (run.alive && run.worker === worker)
                worker.postMessage({ type: 'frame', image }, [image.rgba.buffer])
            } catch (e) {
              fail(run, e.message)
            }
            break
          }
          case 'preview':
            setSample(data)
            setStats(data)
            break
          case 'progress':
            setStats(data)
            break
          case 'checkpoint': {
            const next = data.snapshot
            run.resume = next
            run.saves = run.saves
              .then(() => checkpoint(run.key, 'save', next))
              .then(() => {
                if (run.alive) {
                  setSaved(next.step)
                  setWarning('')
                }
              })
              .catch(() => {
                if (run.alive) setWarning('Could not save this step. Export the result before leaving.')
              })
            break
          }
          case 'done':
            worker.terminate()
            run.worker = null
            setStatus('saving')
            await run.saves
            if (!run.alive) return
            setCloud({
              ...data.cloud,
              registered: source === 'native',
              name: example ? 'Trained cabin' : 'Trained on this device',
            })
            setStatus(data.paused ? 'paused' : 'complete')
            lock(false)
            break
          case 'error':
            fail(run, data.message)
        }
      }
      setStatus('training')
      const params = example
        ? {}
        : {
            ...budget,
            frames: input.frames,
            seed: input.seed,
            maskExterior: source === 'native',
            steps: Math.max(input.frames, budget.steps),
          }
      worker.postMessage(
        { type: 'start', example, ...params, checkpoint: run.resume },
        input ? [input.seed.buffer] : [],
      )
    } catch (e) {
      fail(run, e.message)
    }
  }

  async function clear() {
    const run = ref.current
    setStatus('loading')
    try {
      await run.saves
      await checkpoint(run.key, 'remove')
      if (!run.alive) return
      run.resume = null
      setStats(null)
      setSample(null)
      setCloud(null)
      setSaved(null)
      setWarning('')
      setError('')
    } catch {
      if (run.alive) setError('Could not remove the saved run. Check local storage.')
    }
    if (run.alive) setStatus('ready')
  }
  const label = {
    missing: 'Choose a training file',
    loading: 'Checking local progress…',
    preparing: 'Preparing cameras…',
    training: 'Training on this device',
    pausing: 'Pausing…',
    saving: 'Saving progress…',
    paused: 'Training paused',
    complete: 'Training complete',
    ready: saved !== null ? 'Saved on this device' : 'Ready to train',
  }[status]
  const finished = stats && stats.step === stats.steps
  return (
    <>
      <div className="sf-learn-preview">
        <Preview sample={sample} label="Reference photo" pixels="target" />
        <Preview sample={sample} label="Learned view" pixels="prediction" />
        <div className="sf-learn-score">
          {sample ? (
            <>
              <strong>{sample.quality.toFixed(2)} dB</strong> · started at {sample.before.toFixed(2)} dB
              · {sample.trainCount} training / {sample.holdout} held out
            </>
          ) : (
            <>Compare the reference with the model from the same camera angle.</>
          )}
        </div>
      </div>
      <div className="sf-learn-monitor">
        <div>
          <strong role="status">{label}</strong>
          <span>
            {stats?.step ?? 0} / {stats?.steps ?? (example ? 150 : budget.steps)} steps
          </span>
        </div>
        <progress aria-label="Training steps" max={stats?.steps || 1} value={stats?.step || 0} />
        <div>
          {stats ? (
            <span>
              {stats.count.toLocaleString()} splats · {stats.splits.toLocaleString()} splits ·{' '}
              {stats.pruned.toLocaleString()} pruned
            </span>
          ) : (
            <span>Adaptive 3D Gaussians · directional color</span>
          )}
          {saved !== null && <span>Saved step {saved}</span>}
        </div>
      </div>
      {error && (
        <p role="alert" className="sf-twin-error">
          {error}
        </p>
      )}
      {warning && <p role="alert">{warning}</p>}
      <div className="sf-learn-actions">
        {running ? (
          <button
            className="sf-secondary"
            disabled={status !== 'training'}
            onClick={() => {
              setStatus('pausing')
              ref.current.worker.postMessage({ type: 'pause' })
            }}
          >
            <Pause size={15} /> Pause
          </button>
        ) : (
          <>
            {status !== 'complete' && (
              <button
                className="sf-primary"
                disabled={!['ready', 'paused'].includes(status)}
                onClick={start}
              >
                <Play size={15} />
                {finished
                  ? 'Open saved result'
                  : ref.current.resume
                    ? 'Resume training'
                    : 'Start training'}
              </button>
            )}
            {cloud && (
              <button className="sf-primary" onClick={() => open(cloud)}>
                <Box size={15} /> View trained twin
              </button>
            )}
            {ref.current.resume && (
              <button className="sf-secondary" disabled={status === 'loading'} onClick={clear}>
                <RotateCcw size={15} /> Delete saved run
              </button>
            )}
          </>
        )}
      </div>
      <p className="sf-twin-detail">
        Higher PSNR means lower pixel error on views kept out of optimization. Camera solving and the
        starting mesh may use all photos. Keep this screen open. Pause before leaving to save progress.
      </p>
    </>
  )
}

export default function SplatStudio({ mesh, atlas, back, open }) {
  const native = hasTrainingArchive && Boolean(mesh?.detail)
  const [source, setSource] = useState(native ? 'native' : 'example')
  const [file, setFile] = useState(null)
  const [preset, setPreset] = useState('compact')
  const [locked, lock] = useState(false)
  const budget = presets[preset]
  return (
    <section className="sf-twin sf-learn">
      <div className="sf-twin-top">
        <button className="sf-secondary" disabled={locked} onClick={back}>
          <ArrowLeft size={16} /> Back to viewer
        </button>
        <span className="sf-twin-private">
          <Shield size={14} /> Local only · No uploads
        </span>
      </div>
      <div className="sf-learn-grid">
        <aside className="sf-twin-side">
          <h3>
            <Cpu size={17} /> Train splats · Beta
          </h3>
          <label className="sf-twin-field">
            Photo source
            <select disabled={locked} value={source} onChange={(e) => setSource(e.target.value)}>
              {native && <option value="native">Project reconstruction</option>}
              <option value="file">Calibrated photos (.sftrain)</option>
              <option value="example">Practice cabin</option>
            </select>
          </label>
          {source === 'file' && (
            <input
              type="file"
              disabled={locked}
              aria-label="Calibrated photos"
              accept=".sftrain,.json"
              onChange={(e) => setFile(e.target.files[0] ?? null)}
            />
          )}
          {source !== 'example' ? (
            <>
              <label className="sf-twin-field">
                Training budget
                <select value={preset} disabled={locked} onChange={(e) => setPreset(e.target.value)}>
                  {Object.entries(presets).map(([key, b]) => (
                    <option key={key} value={key}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <p className="sf-twin-detail">
                Up to {budget.limit.toLocaleString()} splats · {budget.edge} px long edge.{' '}
                {preset === 'detail' ? 'Allow extra memory and time.' : 'Start with Compact on phones.'}
              </p>
              <p className="sf-twin-detail">
                {source === 'file'
                  ? 'Use 3–400 posed JPEGs and a seed point cloud in one file up to 64 MB. Select the same file and budget to resume.'
                  : 'Sitefold masks the background using your reconstructed exterior. Review the reference image for missing edges. The original photos stay unchanged.'}
              </p>
            </>
          ) : (
            <p className="sf-twin-detail">
              Learn a model from 12 synthetic views of a cabin. Eleven train the model. The last tests
              it from a new angle.
            </p>
          )}
          {!native && (
            <p className="sf-twin-detail">
              For your own iPhone or iPad photos, run a new on-device exterior reconstruction in
              Photogrammetry first.
            </p>
          )}
        </aside>
        <div className="sf-learn-output">
          <TrainingRun
            mesh={mesh}
            atlas={atlas}
            source={source}
            preset={preset}
            file={file}
            open={open}
            lock={lock}
          />
        </div>
      </div>
    </section>
  )
}
