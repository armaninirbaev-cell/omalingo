'use client';

import {
  type ExerciseAnswer, listeningChoicePrompt, multipleChoicePrompt, previewGrade, shuffled, speakingPrompt, textInputPrompt, wordOrderPrompt,
} from '@omalingo/domain';
import { useState } from 'react';

export interface PreviewExercise {
  id: string; type: string; skill: string; prompt: Record<string, unknown>; hint: string | null;
  accepted: string[]; explanation: string | null;
}

/** Deterministic pseudo-random generator so server and client render the same token order. */
function seeded(seed: string): () => number {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h >>>= 0) % 100000) / 100000;
  };
}

/** For choice exercises the key stores option ids; show the option text the learner sees. */
function acceptedLabels(ex: PreviewExercise): string[] {
  const opts = (ex.prompt.options as Array<{ id: string; text: string }> | undefined) ?? [];
  return ex.accepted.map((a) => opts.find((o) => o.id === a)?.text ?? a);
}

export function LessonPreview({ exercises }: { exercises: PreviewExercise[] }) {
  const [index, setIndex] = useState(0);
  const [results, setResults] = useState<boolean[]>([]);
  const [feedback, setFeedback] = useState<boolean | null>(null);

  if (exercises.length === 0) {
    return <div className="card"><p className="muted">В этой версии ещё нет заданий.</p></div>;
  }
  if (index >= exercises.length) {
    const correct = results.filter(Boolean).length;
    return (
      <div className="card" role="status">
        <h2>Урок пройден: {correct} из {exercises.length}</h2>
        <p className="muted">Ученик пройдёт урок, если верных ответов не меньше порога из настроек экономики (сейчас 60%).</p>
        <div className="row"><button type="button" onClick={() => { setIndex(0); setResults([]); setFeedback(null); }}>Пройти ещё раз</button></div>
      </div>
    );
  }

  const ex = exercises[index]!;
  const answer = (a: ExerciseAnswer) => {
    if (feedback !== null) return;
    const ok = previewGrade(ex.type, a, ex.accepted);
    setFeedback(ok);
    setResults((r) => [...r, ok]);
  };
  const next = () => { setFeedback(null); setIndex((i) => i + 1); };

  return (
    <div className="card" aria-live="polite">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="muted">Задание {index + 1} из {exercises.length} · {ex.type} · {ex.skill}</span>
        <progress max={exercises.length} value={index} aria-label="Прогресс урока" />
      </div>
      <ExerciseBody key={ex.id} ex={ex} locked={feedback !== null} onAnswer={answer} />
      {feedback !== null ? (
        <div className={`card ${feedback ? 'ok' : 'error'}`} style={{ background: 'var(--raised)' }} role="status">
          <strong>{feedback ? 'Верно!' : 'Неверно'}</strong>
          {!feedback && ex.explanation ? <span>{ex.explanation}</span> : null}
          <span className="muted">Принимаемые ответы: {acceptedLabels(ex).join(' / ') || '— ключ не задан —'}</span>
          <div className="row"><button type="button" onClick={next}>{index + 1 < exercises.length ? 'Дальше' : 'Завершить'}</button></div>
        </div>
      ) : null}
    </div>
  );
}

function ExerciseBody({ ex, locked, onAnswer }: { ex: PreviewExercise; locked: boolean; onAnswer: (a: ExerciseAnswer) => void }) {
  const [showHint, setShowHint] = useState(false);
  const hint = ex.hint ? (
    <div>{showHint ? <p className="muted">💡 {ex.hint}</p> : <button type="button" className="secondary" onClick={() => setShowHint(true)}>Подсказка</button>}</div>
  ) : null;

  if (ex.type === 'multiple_choice' || ex.type === 'listening_choice') {
    const listening = ex.type === 'listening_choice' ? listeningChoicePrompt.safeParse(ex.prompt) : null;
    const p = listening ?? multipleChoicePrompt.safeParse(ex.prompt);
    if (!p.success) return <Broken />;
    const audio = listening?.success ? listening.data : null;
    return (
      <>
        {audio ? <Listen text={audio.audio_text} lang={audio.audio_lang} /> : null}
        <h2>{p.data.question}</h2>
        <div className="row">
          {p.data.options.map((o) => (
            <button key={o.id} type="button" className="secondary" disabled={locked} onClick={() => onAnswer({ choice: o.id })}>{o.text}</button>
          ))}
        </div>
        {hint}
      </>
    );
  }
  if (ex.type === 'text_input') {
    const p = textInputPrompt.safeParse(ex.prompt);
    if (!p.success) return <Broken />;
    return <TextInput question={p.data.question} placeholder={p.data.placeholder} locked={locked} onAnswer={onAnswer} hint={hint} />;
  }
  if (ex.type === 'word_order') {
    const p = wordOrderPrompt.safeParse(ex.prompt);
    if (!p.success) return <Broken />;
    return <WordOrder id={ex.id} question={p.data.question} tokens={p.data.tokens} locked={locked} onAnswer={onAnswer} hint={hint} />;
  }
  if (ex.type === 'speaking') {
    const p = speakingPrompt.safeParse(ex.prompt);
    if (!p.success) return <Broken />;
    return <Speaking question={p.data.question} target={p.data.target_text} lang={p.data.speech_lang} locked={locked} onAnswer={onAnswer} hint={hint} />;
  }
  return <p className="error">Тип «{ex.type}» не поддерживается.</p>;
}

/** Admin preview of "say it aloud": recognition happens only on the learner's phone, so here the phrase is typed. */
function Speaking({ question, target, lang, locked, onAnswer, hint }: {
  question: string; target: string; lang: string; locked: boolean; onAnswer: (a: ExerciseAnswer) => void; hint: React.ReactNode;
}) {
  const [text, setText] = useState('');
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) onAnswer({ mode: 'typed', text }); }} style={{ display: 'grid', gap: 10 }}>
      <h2>{question}</h2>
      <p style={{ fontSize: '1.4em' }}>🎙️ «{target}»</p>
      <Listen text={target} lang={lang} hideText />
      <p className="muted">В телефоне ученик скажет фразу в микрофон (распознавание на устройстве, язык {lang}). В предпросмотре — введите то, что «услышал» телефон.</p>
      <input value={text} onChange={(e) => setText(e.target.value)} aria-label="Распознанная фраза" disabled={locked} />
      <div className="row"><button type="submit" disabled={locked || !text.trim()}>Проверить</button></div>
      {hint}
    </form>
  );
}

function TextInput({ question, placeholder, locked, onAnswer, hint }: {
  question: string; placeholder?: string; locked: boolean; onAnswer: (a: ExerciseAnswer) => void; hint: React.ReactNode;
}) {
  const [text, setText] = useState('');
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) onAnswer({ text }); }} style={{ display: 'grid', gap: 10 }}>
      <h2>{question}</h2>
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label="Ваш ответ" disabled={locked} />
      <div className="row"><button type="submit" disabled={locked || !text.trim()}>Проверить</button></div>
      {hint}
    </form>
  );
}

function WordOrder({ id, question, tokens, locked, onAnswer, hint }: {
  id: string; question: string; tokens: string[]; locked: boolean; onAnswer: (a: ExerciseAnswer) => void; hint: React.ReactNode;
}) {
  const [pool] = useState(() => shuffled(tokens.map((t, i) => ({ t, i })), seeded(id)));
  const [picked, setPicked] = useState<number[]>([]);
  return (
    <>
      <h2>{question}</h2>
      <div className="card" style={{ background: 'var(--raised)', minHeight: 48 }} aria-label="Собранное предложение">
        <div className="row">
          {picked.map((i) => (
            <button key={i} type="button" className="secondary" disabled={locked} onClick={() => setPicked((p) => p.filter((x) => x !== i))}>{tokens[i]}</button>
          ))}
        </div>
      </div>
      <div className="row">
        {pool.filter(({ i }) => !picked.includes(i)).map(({ t, i }) => (
          <button key={i} type="button" className="secondary" disabled={locked} onClick={() => setPicked((p) => [...p, i])}>{t}</button>
        ))}
      </div>
      <div className="row"><button type="button" disabled={locked || picked.length === 0} onClick={() => onAnswer({ tokens: picked.map((i) => tokens[i]!) })}>Проверить</button></div>
      {hint}
    </>
  );
}

function Listen({ text, lang, hideText }: { text: string; lang: string; hideText?: boolean }) {
  const [shown, setShown] = useState(false);
  const speak = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  };
  return (
    <div className="row">
      <button type="button" onClick={speak}>🔊 Прослушать</button>
      {hideText ? null : <button type="button" className="secondary" onClick={() => setShown((s) => !s)}>{shown ? 'Скрыть текст' : 'Показать текст'}</button>}
      {shown && !hideText ? <span>{text}</span> : null}
    </div>
  );
}

function Broken() {
  return <p className="error">Задание сохранено в неверном формате и не будет показано ученику корректно.</p>;
}
