'use client';

import { useRef, useState } from 'react';
import {
  addAnnotationAction, deleteAnnotationAction, updateAnnotationAction
} from './actions';

export interface AnnotatorAnnotation {
  id: string;
  x: number;
  y: number;
  kind: string;
  text: string;
  status: string;
  author_id?: string | null;
}

const kindLabels: Record<string, string> = {
  issue: 'Issue',
  question: 'Question',
  check: 'Check',
  note: 'Note'
};

export function DrawingAnnotator({ project, drawingId, mediaType, previewHref, annotations, owner }: {
  project: string;
  drawingId: string;
  mediaType: string;
  previewHref: string;
  annotations: AnnotatorAnnotation[];
  owner: boolean;
}) {
  const [pending, setPending] = useState<{ x: number; y: number } | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const isImage = ['image/jpeg', 'image/png', 'image/webp'].includes(mediaType);

  function clickMark(event: React.MouseEvent<HTMLDivElement>) {
    const box = surface.current?.getBoundingClientRect();
    if (!box || box.width < 1 || box.height < 1) return;
    const x = Math.max(0, Math.min(1000, Math.round(((event.clientX - box.left) / box.width) * 1000)));
    const y = Math.max(0, Math.min(1000, Math.round(((event.clientY - box.top) / box.height) * 1000)));
    setPending({ x, y });
  }

  return <div className="stack">
    <div ref={surface} style={{ position: 'relative', width: '100%', maxWidth: 960, border: '1px solid var(--rule)', borderRadius: 8, overflow: 'hidden', background: 'var(--linen)' }}>
      {isImage
        ? <img src={previewHref} alt="Drawing to annotate" style={{ display: 'block', width: '100%', height: 'auto' }} />
        : <object data={previewHref} type="application/pdf" aria-label="Drawing PDF to annotate" style={{ display: 'block', width: '100%', height: 560 }} />}
      <div role="button" tabIndex={0} aria-label="Click the drawing to place a numbered mark"
        onClick={clickMark}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') setPending({ x: 500, y: 500 }); }}
        style={{ position: 'absolute', inset: 0, cursor: 'crosshair' }} />
      {annotations.map((annotation, index) => <span key={annotation.id} aria-label={`Mark ${index + 1}: ${kindLabels[annotation.kind] ?? annotation.kind}`}
        style={{
          position: 'absolute', left: `${annotation.x / 10}%`, top: `${annotation.y / 10}%`, transform: 'translate(-50%, -50%)',
          minWidth: 24, height: 24, borderRadius: 12, display: 'grid', placeItems: 'center', padding: '0 4px',
          background: annotation.status === 'resolved' ? '#5f6b58' : '#9b2c2c', color: '#fff', fontSize: 12,
          fontWeight: 700, pointerEvents: 'none', boxShadow: '0 0 0 2px #fff'
        }}>{index + 1}</span>)}
      {pending && <span aria-label="Pending mark position"
        style={{
          position: 'absolute', left: `${pending.x / 10}%`, top: `${pending.y / 10}%`, transform: 'translate(-50%, -50%)',
          width: 24, height: 24, borderRadius: 12, border: '2px dashed #1e1e1e', background: 'rgba(255,255,255,.75)',
          display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 700, pointerEvents: 'none'
        }}>+</span>}
    </div>
    <p className="muted">Click the drawing to place a mark. Marks use a 0–1000 grid and stay linked to this drawing revision. Download the marked PDF to share a flattened copy; the original file never changes.</p>

    {pending && <form action={addAnnotationAction} className="stack" onSubmit={() => setPending(null)}>
      <input type="hidden" name="project" value={project} />
      <input type="hidden" name="drawing" value={drawingId} />
      <input type="hidden" name="x" value={pending.x} />
      <input type="hidden" name="y" value={pending.y} />
      <h3>New mark at {pending.x}, {pending.y}</h3>
      <label>Kind<select name="kind" defaultValue="note" required>
        {Object.entries(kindLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>Note<textarea name="text" required maxLength={1000} rows={2} placeholder="Describe the issue, question or check." /></label>
      <div className="review-actions">
        <button className="button secondary">Add mark</button>
        <button type="button" className="button secondary" onClick={() => setPending(null)}>Cancel mark</button>
      </div>
    </form>}

    <div className="stack">
      {annotations.length === 0
        ? <p className="empty">No marks on this drawing yet. Click the drawing to add the first one.</p>
        : annotations.map((annotation, index) => <article key={annotation.id} className="panel integration stack">
          <div className="panel-heading">
            <div><p className="eyebrow">Mark {index + 1} · {kindLabels[annotation.kind] ?? 'Note'} · {annotation.x}, {annotation.y}</p>
              <p>{annotation.text}</p></div>
            <span className="status">{annotation.status === 'resolved' ? 'Resolved' : 'Open'}</span>
          </div>
          {owner && <div className="review-actions">
            {annotation.status !== 'resolved' && <form action={updateAnnotationAction}>
              <input type="hidden" name="project" value={project} />
              <input type="hidden" name="annotation" value={annotation.id} />
              <input type="hidden" name="status" value="resolved" />
              <button className="button secondary">Resolve mark</button>
            </form>}
            <details>
              <summary>Edit mark</summary>
              <form action={updateAnnotationAction} className="stack">
                <input type="hidden" name="project" value={project} />
                <input type="hidden" name="annotation" value={annotation.id} />
                <label>Kind<select name="kind" defaultValue={annotation.kind}>
                  {Object.entries(kindLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select></label>
                <label>Note<textarea name="text" defaultValue={annotation.text} required maxLength={1000} rows={2} /></label>
                <button className="button secondary">Save changes</button>
              </form>
            </details>
            <details>
              <summary>Delete mark</summary>
              <form action={deleteAnnotationAction} className="stack">
                <input type="hidden" name="project" value={project} />
                <input type="hidden" name="annotation" value={annotation.id} />
                <label className="checkbox"><input type="checkbox" name="confirm" value="yes" required /> I understand this removes the mark from this drawing.</label>
                <button className="button secondary">Delete mark</button>
              </form>
            </details>
          </div>}
        </article>)}
    </div>
  </div>;
}
