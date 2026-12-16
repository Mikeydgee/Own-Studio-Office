import type { ReactNode } from 'react';
import { answerTaskQuestion, raiseTaskQuestion } from './studio-actions';
import {
  taskAnswerMax, taskAnswerMin, taskQuestionMax, taskQuestionMin, taskQuestionState, type TaskQuestion
} from '../lib/task-questions';
import { team, ukDate, type Task } from '../lib/studio';

function AskForm({ task, question }: { task: Task; question?: TaskQuestion }) {
  return <details className="mail task-question-ask" open={!question}>
    <summary>{question ? 'Ask another question' : 'Ask Robin Banks for information'}</summary>
    <form action={raiseTaskQuestion} className="stack">
      <input type="hidden" name="task" value={task.id} />
      <label>What do you need from Robin Banks?
        <textarea name="question" required minLength={taskQuestionMin} maxLength={taskQuestionMax} rows={3}
          placeholder="Name the exact fact, decision or measurement that is missing." />
        <small className="muted">Only the fact that is missing. The task stays with {team[task.agent].name}.</small>
      </label>
      <button className="button secondary">Send question to Robin Banks</button>
    </form>
  </details>;
}

function AnswerForm({ task, question, askedBy }: { task: Task; question: TaskQuestion; askedBy: string }) {
  return <form action={answerTaskQuestion} className="stack">
    <input type="hidden" name="task" value={task.id} />
    <input type="hidden" name="question" value={question.id} />
    <label>Your answer for {askedBy}
      <textarea name="answer" required minLength={taskAnswerMin} maxLength={taskAnswerMax} rows={4}
        placeholder="Give the exact fact or decision that unblocks the desk." />
      <small className="muted">The answer is stored with the task and returns it to {askedBy}.</small>
    </label>
    <div className="project-buttons">
      {!task.project_id && <button className="button" name="mode" value="continue">Answer and continue draft</button>}
      <button className="button secondary" name="mode" value="save">Save answer only</button>
    </div>
    {!task.project_id && <small className="muted">Continuing makes a new draft for review. It does not send client mail.</small>}
  </form>;
}

function AskState({ task }: { task: Task }) {
  return <section className="task-question-panel" id="task-question">
    <div className="task-question-head">
      <div><p className="eyebrow">Blocked work</p><h3>Ask Robin Banks for information</h3></div>
      <span className="task-question-state" data-state="none">Not asked</span>
    </div>
    <p className="muted">A question pauses this task at the desk without sending it anywhere. Robin Banks answers on the task, and the desk can continue.</p>
    <AskForm task={task} />
  </section>;
}

function QuestionHead({ question, askedBy }: { question: TaskQuestion; askedBy: string }) {
  return <>
    <div className="task-question-head">
      <div><p className="eyebrow">Question for Robin Banks</p>
        <h3>{question.status === 'waiting' ? 'Waiting for facts' : 'Answer received'}</h3></div>
      <span className="task-question-state" data-state={question.status}>{taskQuestionState(question)}</span>
    </div>
    <p className="muted">{askedBy} asked · {ukDate.format(new Date(question.asked_at))}</p>
    <p className="prose task-question-text">{question.question}</p>
  </>;
}

function WaitingState({ task, question, askedBy, owner, preview }: {
  task: Task; question: TaskQuestion; askedBy: string; owner: boolean; preview: boolean;
}) {
  if (preview) return <p className="notice">This preview shows the request. The signed-in owner answers it on the task.</p>;
  if (owner) return <AnswerForm task={task} question={question} askedBy={askedBy} />;
  return <p className="notice">The task stays with {askedBy} until Robin Banks answers.</p>;
}

function AnsweredState({ question, askedBy, askForm }: {
  question: TaskQuestion; askedBy: string; askForm: ReactNode;
}) {
  return <>
    <div className="task-question-answer">
      <p className="eyebrow">Robin Banks’s answer</p>
      <p className="prose">{question.answer ?? ''}</p>
      <p className="muted">The task is back with {askedBy} and can continue.</p>
    </div>
    {askForm}
  </>;
}

/**
 * A task can stop at its desk for facts only Robin Banks has. The question is
 * stored on the task; it is not a handoff and does not move the work.
 */
export function TaskQuestionPanel({ task, question, owner, preview = false }: {
  task: Task; question?: TaskQuestion; owner: boolean; preview?: boolean;
}) {
  const canAsk = !preview && task.agent !== 'michael' && task.status !== 'running' && task.status !== 'done';
  if (!question) return canAsk ? <AskState task={task} /> : null;

  const askedBy = team[question.asked_by].name;
  const askForm = canAsk ? <AskForm task={task} question={question} /> : null;
  return <section className="task-question-panel" data-state={question.status} id="task-question">
    <QuestionHead question={question} askedBy={askedBy} />
    {question.status === 'waiting'
      ? <WaitingState task={task} question={question} askedBy={askedBy} owner={owner} preview={preview} />
      : <AnsweredState question={question} askedBy={askedBy} askForm={askForm} />}
  </section>;
}
