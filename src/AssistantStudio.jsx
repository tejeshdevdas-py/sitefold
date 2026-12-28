import { useEffect, useRef, useState } from 'react'
import { ArrowUp, ArrowUpRight, Check, MapPin, RotateCcw, ShieldCheck } from 'lucide-react'
import { nativeAssistantIntent, nativeAssistantStatus } from './assistantNative.js'
import { askProject } from './assistantQuery.js'
import { MAX_QUESTION } from './assistantScope.js'
import './assistantStudio.css'

const conversations = new Map()
let appleIntentEnabled = true
const blank = () => ({ turns: [], memory: {} })
const prompts = [
  'What is the total floor area?',
  'Which room is largest?',
  'Show open field notes',
  'What is the estimate total?',
  'What changed since the last visit?',
]
const mode = {
  ready: 'Apple Intelligence ready · Beta',
  unsupported: 'Built-in project tools',
  unavailable: 'Apple Intelligence unavailable',
  disabled: 'Apple Intelligence is off',
  failed: 'Built-in project tools',
  web: 'Built-in project tools',
}
const discardPreview = (turn) => {
  if (!turn.answer?.preview) return turn
  const { preview, ...answer } = turn.answer
  return { ...turn, answer: { ...answer, text: 'Preview discarded.' } }
}

function Result({ answer, reply, preview, confirm, discard, open, choose, jump }) {
  const { title, text, rows, detail, sources, choices, tool, model } = answer
  return (
    <article className="as-answer" aria-label="Assistant answer">
      <h4>{title}</h4>
      {text && <p>{text}</p>}
      {!!rows?.length && (
        <dl className="as-result">
          {rows.map(({ label, value, note }, i) => (
            <div key={i}>
              <dt>
                {label}
                {note && <small>{note}</small>}
              </dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {detail && <p className="as-detail">{detail}</p>}
      {choices?.length && reply && (
        <div className="as-links">
          {choices.map(({ id, label }) => (
            <button type="button" key={id} onClick={() => reply(label, id)}>
              {label}
            </button>
          ))}
        </div>
      )}
      {preview && (
        <div className="as-preview">
          <ul>
            {preview.details.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
          <div className="as-links">
            <button type="button" className="fs-primary" onClick={confirm}>
              <Check size={16} aria-hidden="true" /> Apply change
            </button>
            <button type="button" onClick={discard}>
              Discard preview
            </button>
          </div>
        </div>
      )}
      {(tool || !!sources?.length) && (
        <div className="as-links as-sources">
          {sources?.map(({ id, type, label, floorId }) =>
            type === 'room' ? (
              <button type="button" key={id} onClick={() => jump?.(floorId, id)}>
                <MapPin size={14} aria-hidden="true" /> {label}
              </button>
            ) : (
              <span key={id}>{label}</span>
            ),
          )}
          {tool && (
            <button
              type="button"
              onClick={() => (['design', 'visits'].includes(tool) ? choose(tool) : open(tool))}
            >
              {
                { notes: 'Field notes', estimate: 'Estimate', visits: 'Progress', design: 'Design' }[
                  tool
                ]
              }
              <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {model && <small className="as-model">Interpreted with Apple Intelligence</small>}
    </article>
  )
}

export default function AssistantStudio({
  project,
  floor,
  units,
  room,
  open,
  commit,
  run,
  choose,
  commitEstimate,
  jump,
}) {
  const key = project.id
  const [dialogue, setDialogue] = useState(() => conversations.get(key) ?? blank())
  const [text, setText] = useState('')
  const [status, setStatus] = useState('web')
  const [busy, setBusy] = useState(false)
  const [useModel, setUseModel] = useState(() => appleIntentEnabled)
  const active = useRef(0)
  const current = useRef({ project, floor, room, units })
  const history = useRef(null)
  const input = useRef(null)
  const live = useRef(dialogue)
  const previewFor = useRef(null)
  current.current = { project, floor, room, units }

  const save = (next) => {
    live.current = next
    setDialogue(next)
    if (conversations.has(key)) conversations.delete(key)
    conversations.set(key, {
      ...next,
      turns: next.turns.map((turn) =>
        turn.answer
          ? discardPreview(turn)
          : {
              ...turn,
              answer: { title: 'Question stopped' },
            },
      ),
    })
    if (conversations.size > 6) conversations.delete(conversations.keys().next().value)
  }

  useEffect(() => {
    setDialogue(conversations.get(key) ?? blank())
    live.current = conversations.get(key) ?? blank()
    setText('')
    setBusy(false)
    previewFor.current = null
    return () => {
      active.current += 1
    }
  }, [key])

  useEffect(() => {
    let mounted = true
    nativeAssistantStatus().then((next) => {
      if (mounted) setStatus(next)
    })
    return () => {
      mounted = false
    }
  }, [])

  useEffect(() => {
    const pane = history.current
    const turn = pane?.querySelector('.as-turn:last-of-type')
    if (pane && turn) {
      pane.scrollTop += turn.getBoundingClientRect().top - pane.getBoundingClientRect().top - 10
    }
  }, [dialogue, busy])

  const setLast = (answer) =>
    save({
      ...live.current,
      turns: live.current.turns.map((turn, i, turns) =>
        i === turns.length - 1 ? { ...turn, answer } : turn,
      ),
    })

  async function ask(question, selection) {
    const prompt = question.trim().slice(0, MAX_QUESTION)
    if (!prompt) return
    const serial = ++active.current
    const memory = live.current.memory
    const args = { ...current.current, question: prompt, memory, selection }
    const turns = [...live.current.turns.map(discardPreview).slice(-19), { question: prompt }]
    save({ turns, memory })
    setText('')
    setBusy(true)
    previewFor.current = null
    try {
      let result = askProject(args)
      if (result.suggestModel && status === 'ready' && useModel) {
        const model = await nativeAssistantIntent(args)
        if (serial !== active.current) return
        if (model) result = askProject({ ...args, ...current.current, model })
      }
      if (serial !== active.current) return
      if (result.answer.preview) previewFor.current = args.project
      save({
        turns: [...turns.slice(0, -1), { question: prompt, answer: result.answer }],
        memory: result.state,
      })
    } catch (error) {
      if (serial === active.current)
        setLast({ title: 'Unable to read this project', text: error.message })
    } finally {
      if (serial === active.current) setBusy(false)
    }
  }

  function stop() {
    active.current += 1
    setBusy(false)
    setLast({ title: 'Question stopped' })
  }

  function clear() {
    active.current += 1
    previewFor.current = null
    setBusy(false)
    setText('')
    save(blank())
    input.current?.focus()
  }

  function applyPreview() {
    const turn = live.current.turns.at(-1)
    const preview = turn?.answer?.preview
    if (!preview || !previewFor.current) return
    if (previewFor.current !== project) {
      setLast({ title: 'The project changed', text: 'Ask again to review the current plan.' })
      return
    }
    previewFor.current = null
    run(async () => {
      if (preview.kind === 'estimate') await commitEstimate(preview.line, 'Estimate line added', false)
      else commit(preview.floor, preview.name, false)
      setLast({ title: 'Change applied', text: preview.name })
    })
  }

  const { turns } = dialogue
  return (
    <>
      <section className="as-main" aria-label="Project conversation">
        <div className="as-head">
          <span>
            <span className="as-dot" /> On this device
          </span>
          <button type="button" onClick={clear} disabled={!turns.length}>
            <RotateCcw size={14} aria-hidden="true" /> Clear conversation
          </button>
        </div>
        <div className="as-thread" role="log" aria-label="Conversation" ref={history}>
          {!turns.length && (
            <div className="as-welcome">
              <h3>Ask your project</h3>
              <p>Find measurements, estimate quantities, field notes and changes across the plan.</p>
              <div className="as-links">
                {prompts.slice(0, 3).map((prompt) => (
                  <button type="button" key={prompt} onClick={() => ask(prompt)}>
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}
          {turns.map(({ question, answer }, i) => (
            <div className="as-turn" key={i}>
              <p className="as-question">{question}</p>
              {answer && (
                <Result
                  answer={answer}
                  reply={!busy && i === turns.length - 1 ? ask : null}
                  preview={i === turns.length - 1 ? answer.preview : null}
                  confirm={applyPreview}
                  discard={() => {
                    previewFor.current = null
                    setLast({ title: 'Preview discarded' })
                  }}
                  {...{ open, choose, jump }}
                />
              )}
            </div>
          ))}
          {busy && (
            <p className="as-work" role="status">
              Interpreting your question…
            </p>
          )}
        </div>
        <form
          className="as-composer"
          onSubmit={(event) => {
            event.preventDefault()
            if (!busy) void ask(text)
          }}
        >
          <label>
            <span className="as-sr">Ask about this project</span>
            <textarea
              ref={input}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing &&
                  !busy
                ) {
                  event.preventDefault()
                  void ask(text)
                }
              }}
              maxLength={MAX_QUESTION}
              placeholder="Ask about this project…"
              rows={2}
            />
          </label>
          {busy ? (
            <button type="button" onClick={stop}>
              Stop
            </button>
          ) : (
            <button className="fs-primary" type="submit" disabled={!text.trim()}>
              <ArrowUp size={16} aria-hidden="true" /> Ask
            </button>
          )}
        </form>
      </section>
      <aside className="as-advice" aria-label="Assistant settings and examples">
        <div className="as-device">
          <ShieldCheck size={19} aria-hidden="true" />
          <div>
            <strong>Question interpretation</strong>
            <p>{status === 'ready' && !useModel ? mode.web : mode[status]}</p>
          </div>
        </div>
        {status === 'ready' && (
          <label className="as-setting">
            <input
              type="checkbox"
              checked={useModel}
              onChange={(event) => {
                appleIntentEnabled = event.target.checked
                setUseModel(appleIntentEnabled)
              }}
            />
            Use Apple Intelligence for interpretation
          </label>
        )}
        <details className="as-examples">
          <summary>Examples and shortcuts</summary>
          <div className="as-links">
            {[
              ...prompts.slice(3),
              'Show the dimensions of this room',
              'Add a note: Verify the window width',
              'Set ceiling height to 2.8 m',
            ].map((prompt) => (
              <button type="button" key={prompt} disabled={busy} onClick={() => ask(prompt)}>
                {prompt}
              </button>
            ))}
          </div>
          <p>Follow up with “In square feet?” or ask about another room.</p>
        </details>
      </aside>
    </>
  )
}
