'use client';

import { useActionState, useState } from 'react';
import { CircleHelp, Plus } from 'lucide-react';
import { questionSources, type QuestionActionState } from '../../lib/questions';
import { addQuestion } from './actions';
import { DialogShell } from './dialog-shell';
import styles from './questions.module.css';

export function AddQuestionDialog({ origin, onClose }: {
  origin: 'questions' | 'preview'; onClose: () => void;
}) {
  const [state, action, pending] = useActionState(addQuestion, {} as QuestionActionState);
  const [question, setQuestion] = useState('');
  const [askerName, setAskerName] = useState('');
  const [askerEmail, setAskerEmail] = useState('');
  const [source, setSource] = useState('email');

  return <DialogShell id="question-add" titleId="question-add-title" eyebrow="Waiting list" title="Add a question" onClose={onClose}>
    <p className={styles.lead}>Use this for a question that came by email, phone or in person. It joins the waiting list and gets a suggested reply. The customer’s email stays private and is never shown on /answers.</p>
    <form action={action} className={`stack ${styles.addForm}`}>
      <input type="hidden" name="origin" value={origin} />
      <label>What did they ask?
        <textarea name="question" required maxLength={1000} rows={4} value={question}
          onChange={(event) => setQuestion(event.target.value)}
          aria-invalid={state.field === 'question' || undefined}
          placeholder="Do you charge for the first consultation?" />
      </label>
      <div className="form-grid">
        <label>Who asked
          <input name="asker_name" maxLength={120} value={askerName}
            onChange={(event) => setAskerName(event.target.value)}
            aria-invalid={state.field === 'asker_name' || undefined} placeholder="Alex Sample" />
        </label>
        <label>Email (kept private)
          <input name="asker_email" type="email" maxLength={254} value={askerEmail}
            onChange={(event) => setAskerEmail(event.target.value)}
            aria-invalid={state.field === 'asker_email' || undefined} placeholder="alex@example.com" />
        </label>
        <label>How it came in
          <select name="source" value={source} onChange={(event) => setSource(event.target.value)}>
            {Object.entries(questionSources).map(([value, label]) =>
              <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      <p className="question-privacy-note"><CircleHelp size={14} aria-hidden />
        The topic is chosen for you. You can edit the public wording before it is published. Never put a customer’s email in the public question.
      </p>
      {state.error && <p role="alert" className={`notice ${styles.notice}`}>{state.error}</p>}
      <div className={styles.formActions}>
        <button className={`button question-approve ${styles.primaryButton}`} disabled={pending}>
          <Plus size={15} aria-hidden /> {pending ? 'Adding…' : 'Add to waiting list'}
        </button>
        <button type="button" className="button secondary" onClick={onClose} disabled={pending}>Cancel</button>
      </div>
    </form>
  </DialogShell>;
}
