import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router'

import { useMe } from '../api/auth'
import { useMeta } from '../api/requests'
import { useAssistant } from '../assistant/store'
import { MapSheet } from '../components/MapSheet'
import { SignInPrompt } from '../components/SignInPrompt'
import { cx } from '../lib/cx'
import { FIELD, PRIMARY, QUIET, SECONDARY } from '../lib/ui'

const QUESTION_MAX = 2000
const SUGGESTIONS = [
  'How do I post a request?',
  'Who can see where I am?',
  'How do trust levels work?',
  'Kifech nwalli helper?',
]

export default function AssistantSheet() {
  const navigate = useNavigate()
  const close = useCallback(() => navigate('/'), [navigate])
  const me = useMe()

  return (
    <MapSheet title="Assistant" onClose={close}>
      {me.isPending ? (
        <p className="text-base text-ink-2">Checking who you are</p>
      ) : me.data ? (
        <Conversation />
      ) : (
        <SignInPrompt reason="Sign in to ask the assistant." />
      )}
    </MapSheet>
  )
}

function Conversation() {
  const { messages, answering, error, ask, stop, clear } = useAssistant()
  const meta = useMeta()
  const [question, setQuestion] = useState('')
  const list = useRef<HTMLOListElement>(null)
  const inputId = useId()
  const last = messages[messages.length - 1]

  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
  }, [messages.length, last?.content])

  const submit = (text = question) => {
    const trimmed = text.trim()
    if (!trimmed || answering) return
    ask(trimmed)
    setQuestion('')
  }
  const emergency = meta.data?.emergency_numbers.slice(0, 2).map((entry) => `${entry.name} ${entry.number}`)

  return (
    <div className="flex flex-col gap-4">
      <p className="text-base text-ink-2">
        Ask how Faz3a works: posting, alerts, trust levels, organizations. It can't give medical advice.
        {emergency && ` If a life is at risk, call ${emergency.join(' or ')} first.`}
      </p>

      {messages.length === 0 ? (
        <div className="flex flex-wrap gap-2">
          {SUGGESTIONS.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => submit(suggestion)}
              className="rounded-chip border border-rule bg-paper px-3 py-1.5 text-sm text-ink hover:border-ink-2"
            >
              {suggestion}
            </button>
          ))}
        </div>
      ) : (
        <ol
          ref={list}
          role="log"
          aria-label="Conversation"
          aria-busy={answering}
          className="flex max-h-[50vh] flex-col gap-2 overflow-y-auto overscroll-contain"
        >
          {messages.map((message, index) => (
            <li
              key={index}
              className={cx(
                'rounded-control px-3 py-2',
                message.role === 'user' ? 'bg-limewash' : 'border border-rule',
              )}
            >
              <p className="text-sm text-ink-2">{message.role === 'user' ? 'You' : 'Assistant'}</p>
              <p dir="auto" className="text-base whitespace-pre-line text-ink">
                {message.content || (answering && index === messages.length - 1 ? 'Thinking' : '')}
              </p>
            </li>
          ))}
        </ol>
      )}

      {error && (
        <p role="alert" className="text-sm text-ink">
          {error}
        </p>
      )}

      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <label htmlFor={inputId} className="sr-only">
          Your question
        </label>
        <textarea
          id={inputId}
          dir="auto"
          rows={2}
          maxLength={QUESTION_MAX}
          value={question}
          placeholder="Ask in Derja, Arabic, French or English"
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              submit()
            }
          }}
          className={cx(FIELD, 'resize-none')}
        />
        {answering ? (
          <button type="button" onClick={stop} className={SECONDARY}>
            Stop
          </button>
        ) : (
          <button type="submit" disabled={!question.trim()} className={PRIMARY}>
            Ask
          </button>
        )}
      </form>
      {messages.length > 0 && !answering && (
        <button type="button" onClick={clear} className={cx(QUIET, 'self-start')}>
          Start over
        </button>
      )}
    </div>
  )
}
