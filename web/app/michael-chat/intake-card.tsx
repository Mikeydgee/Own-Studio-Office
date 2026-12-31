'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import type { ChatMessage } from '../../lib/chat';
import { applyRobinIntake } from './actions';

type Intake = NonNullable<ChatMessage['intake']>;
type Stage = 'client' | 'project';
type Saved = { clientId: string; projectId: string | null };

export function RobinIntakeCard({ replyId, intake }: { replyId: string; intake: Intake }) {
  const heading = useId();
  const [saved, setSaved] = useState<Saved | null>(null);
  const [pending, setPending] = useState<Stage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const restoreToStatus = useRef(false);
  const client = intake.clientId ?? saved?.clientId;
  const project = intake.projectId ?? saved?.projectId;
  const hasProject = Boolean(intake.projectTitle || intake.projectType || intake.brief || project);
  const readyProject = Boolean(intake.projectTitle && intake.projectType);
  const title = hasProject ? 'Client and project draft' : 'Client draft';

  useEffect(() => {
    if (!pending && restoreToStatus.current) {
      restoreToStatus.current = false;
      statusRef.current?.focus();
    }
  }, [client, project, pending]);

  const apply = async (action: Stage, button: HTMLButtonElement) => {
    if (busy.current) return;
    busy.current = true;
    setPending(action);
    setError(null);
    try {
      const result = await applyRobinIntake(replyId, action);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      restoreToStatus.current = document.activeElement === button || document.activeElement === document.body;
      setSaved(result);
    } catch {
      setError('Could not confirm the save. Try again to check this draft.');
    } finally {
      busy.current = false;
      setPending(null);
    }
  };

  const status = project ? 'Client linked · Project saved' : client ? 'Client linked' : 'Not saved';
  return <section className="chat-intake" aria-labelledby={heading}>
    <h3 id={heading}>{title}</h3>
    <p className="chat-intake-status" ref={statusRef} tabIndex={-1}>
      <span role="status">{status}</span>
    </p>
    {!client && <div className="chat-intake-proposal">
      <h4>Proposed client details</h4>
      <dl>
        <div><dt>Client</dt><dd>{intake.clientName}</dd></div>
        {intake.clientEmail && <div><dt>Email</dt><dd>{intake.clientEmail}</dd></div>}
        {intake.clientCompany && <div><dt>Company</dt><dd>{intake.clientCompany}</dd></div>}
      </dl>
    </div>}
    {!project && hasProject && <div className="chat-intake-proposal">
      <h4>Proposed project details</h4>
      {(intake.projectTitle || intake.projectType) && <dl>
        {intake.projectTitle && <div><dt>Project</dt><dd>{intake.projectTitle}</dd></div>}
        {intake.projectType && <div><dt>Type</dt><dd>{intake.projectType}</dd></div>}
      </dl>}
      {intake.brief && <details className="chat-intake-brief">
        <summary>Show brief</summary>
        <p>{intake.brief}</p>
      </details>}
    </div>}
    <div className="chat-intake-actions" aria-busy={pending !== null}>
      {!client && <button type="button" className="button" aria-disabled={pending !== null}
        onClick={(event) => void apply('client', event.currentTarget)}>
        {pending === 'client' ? 'Creating client…' : 'Create client'}
      </button>}
      {client && <Link className="text-link" prefetch={false} href={`/customers/client/${client}`}>Open client</Link>}
      {client && !project && readyProject && <button type="button" className="button" aria-disabled={pending !== null}
        onClick={(event) => void apply('project', event.currentTarget)}>
        {pending === 'project' ? 'Creating project…' : 'Create project'}
      </button>}
      {project && <Link className="text-link" prefetch={false} href={`/projects/${project}`}>Open saved project</Link>}
    </div>
    {client && !project && hasProject && !readyProject &&
      <p className="chat-intake-hint">Start a new intake with the full client details, project title and type to prepare a project draft.</p>}
    {client && !project && readyProject && <p className="chat-intake-hint">Project not saved yet.</p>}
    <p className="chat-intake-hint">Saving here won’t email the client or share the project.</p>
    {error && <p className="chat-intake-error" role="alert">{error}</p>}
  </section>;
}
