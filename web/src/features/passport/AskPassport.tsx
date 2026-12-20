import { useRef, useState } from 'react';
import { api, errorCopy } from '../../lib/api';
import './ask.css';

const suggestions = ['من أين هذا العسل؟', 'متى تم حصاده وتعبئته؟', 'كم مرة مُسح هذا الرمز؟'];

type State = { state: 'idle' } | { state: 'asking'; question: string } |
  { state: 'answered'; question: string; answer: string } | { state: 'error'; message: string };

/** Short Arabic Q&A about this jar. The server answers only from the passport's published fields. */
export function AskPassport({ code }: { code: string }) {
  const [text, setText] = useState('');
  const [state, setState] = useState<State>({ state: 'idle' });
  const run = useRef(0);

  async function ask(raw: string) {
    const question = raw.trim();
    if (question.length < 2 || state.state === 'asking') return;
    const id = ++run.current;
    setState({ state: 'asking', question });
    try {
      const { answer } = await api.ask(code, question);
      if (run.current === id) setState({ state: 'answered', question, answer });
    } catch (error) {
      if (run.current === id) setState({ state: 'error', message: errorCopy(error, 'تعذّر الحصول على إجابة. حاول مرة أخرى.') });
    }
  }

  return <section className="card ask" aria-labelledby="ask-title">
    <h2 id="ask-title">اسأل الجواز</h2>
    <p className="small subtle">اكتب سؤالاً قصيراً عن هذه العبوة. يجيب مساعد آلي من بيانات الدفعة المنشورة فقط، وقد يخطئ، فارجع للبيانات أعلاه عند الشك.</p>
    <div className="ask-chips" role="group" aria-label="أسئلة مقترحة">
      {suggestions.map((item) => <button key={item} type="button" className="button secondary"
        disabled={state.state === 'asking'} onClick={() => { setText(item); void ask(item); }}>{item}</button>)}
    </div>
    <form onSubmit={(event) => { event.preventDefault(); void ask(text); }}>
      <div className="field"><label htmlFor="ask-input">سؤالك</label>
        <input id="ask-input" type="text" value={text} maxLength={300} autoComplete="off"
          onChange={(event) => setText(event.target.value)} /></div>
      <button className="button primary" type="submit" disabled={state.state === 'asking' || text.trim().length < 2}>
        {state.state === 'asking' ? 'جارٍ التفكير…' : 'اسأل'}
      </button>
    </form>
    <div className="ask-answer" aria-live="polite">
      {state.state === 'answered' ? <>
        <p className="small subtle">{state.question}</p><p>{state.answer}</p>
      </> : null}
      {state.state === 'error' ? <p role="alert" className="ask-error">{state.message}</p> : null}
    </div>
  </section>;
}
