'use client';

import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent, type PointerEvent } from 'react';
import {
  isProjectPhotoType, projectPhotoCropHeight, projectPhotoCropWidth, projectPhotoExtension, projectPhotoLimit, projectPhotoTypes
} from '../../lib/project-image';

const maxZoom = 3;

type Crop = { zoom: number; x: number; y: number };
type Source = { file: File; url: string; width: number; height: number; image: HTMLImageElement };
type Applied = { url: string; name: string; file: File; crop: Crop };

const centerCrop: Crop = { zoom: 1, x: 0, y: 0 };
const photoProblem = 'Choose a JPG, PNG or WebP image up to 8 MB.';
const cropProblem = 'The photo could not be cropped. Try again or choose another image.';

/** Keep the photo covering the frame at the current zoom and position. */
function clampCrop(crop: Crop, source: Pick<Source, 'width' | 'height'>, frameWidth: number, frameHeight: number): Crop {
  if (!frameWidth || !frameHeight) return crop;
  const zoom = Math.min(maxZoom, Math.max(1, crop.zoom));
  const scale = Math.max(frameWidth / source.width, frameHeight / source.height) * zoom;
  const maxX = Math.max(0, (source.width * scale - frameWidth) / 2);
  const maxY = Math.max(0, (source.height * scale - frameHeight) / 2);
  return {
    zoom,
    x: Math.min(maxX, Math.max(-maxX, crop.x)),
    y: Math.min(maxY, Math.max(-maxY, crop.y))
  };
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The image could not be opened.'));
    image.src = url;
  });
}

async function cropToFile(source: Source, crop: Crop, frameWidth: number, frameHeight: number, name: string) {
  const canvas = document.createElement('canvas');
  canvas.width = projectPhotoCropWidth;
  canvas.height = projectPhotoCropHeight;
  const context = canvas.getContext('2d');
  if (!context) return null;
  const scale = Math.max(frameWidth / source.width, frameHeight / source.height) * crop.zoom;
  const width = Math.max(1, Math.min(source.width, frameWidth / scale));
  const height = Math.max(1, Math.min(source.height, frameHeight / scale));
  const left = Math.min(source.width - width, Math.max(0, source.width / 2 - crop.x / scale - width / 2));
  const top = Math.min(source.height - height, Math.max(0, source.height / 2 - crop.y / scale - height / 2));
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source.image, left, top, width, height, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  if (!blob) return null;
  return new File([blob], name, { type: 'image/jpeg' });
}

/**
 * A project photo file field with a 16:10 crop step. The cropped 1600 × 1000
 * JPEG replaces the chosen file in the field, so the normal form action saves it.
 * When an existing photo URL is supplied, the user can also re-open the saved
 * photo in the crop editor without choosing a file again.
 */
export function ProjectPhotoInput({ name = 'image', label, required, existingSrc }: {
  name?: string; label: string; required?: boolean; existingSrc?: string | null;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; origin: Crop } | null>(null);
  const sourceRef = useRef<Source | null>(null);
  const cropRef = useRef<Crop>(centerCrop);
  const visibleRef = useRef<Crop>(centerCrop);
  const appliedRef = useRef<Applied | null>(null);
  const pendingRef = useRef(false);
  const applyingRef = useRef(false);
  const zoomId = useId();

  const [source, setSource] = useState<Source | null>(null);
  const [crop, setCrop] = useState<Crop>(centerCrop);
  const [applied, setApplied] = useState<Applied | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [needsApply, setNeedsApply] = useState(false);
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const visible = source ? clampCrop(crop, source, frame.width, frame.height) : crop;
  visibleRef.current = visible;

  useEffect(() => {
    pendingRef.current = Boolean(source) && needsApply;
  }, [source, needsApply]);

  useEffect(() => {
    const node = frameRef.current;
    if (!node || !editorOpen) return;
    const measure = () => setFrame({ width: node.clientWidth, height: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [editorOpen, source]);

  useEffect(() => () => {
    if (sourceRef.current) URL.revokeObjectURL(sourceRef.current.url);
    if (appliedRef.current) URL.revokeObjectURL(appliedRef.current.url);
  }, []);

  const updateCrop = useCallback((next: Crop) => {
    const current = sourceRef.current;
    const node = frameRef.current;
    const clamped = current && node ? clampCrop(next, current, node.clientWidth, node.clientHeight) : next;
    cropRef.current = clamped;
    setCrop(clamped);
    setNeedsApply(true);
  }, []);

  const clearPhoto = useCallback((clearInput: boolean) => {
    if (sourceRef.current) URL.revokeObjectURL(sourceRef.current.url);
    if (appliedRef.current) URL.revokeObjectURL(appliedRef.current.url);
    sourceRef.current = null;
    appliedRef.current = null;
    cropRef.current = centerCrop;
    pendingRef.current = false;
    if (clearInput && inputRef.current) inputRef.current.value = '';
    setSource(null);
    setApplied(null);
    setCrop(centerCrop);
    setNeedsApply(false);
    setEditorOpen(false);
    if (clearInput) setError(null);
  }, []);

  function restoreAppliedFile() {
    const input = inputRef.current;
    if (!input) return;
    if (appliedRef.current) {
      const transfer = new DataTransfer();
      transfer.items.add(appliedRef.current.file);
      input.files = transfer.files;
    } else {
      input.value = '';
    }
  }

  async function openPhotoFile(file: File) {
    const url = URL.createObjectURL(file);
    try {
      const image = await loadImage(url);
      if (!image.naturalWidth || !image.naturalHeight) throw new Error('The image is empty.');
      if (sourceRef.current) URL.revokeObjectURL(sourceRef.current.url);
      if (appliedRef.current) {
        URL.revokeObjectURL(appliedRef.current.url);
        appliedRef.current = null;
      }
      const next: Source = { file, url, width: image.naturalWidth, height: image.naturalHeight, image };
      sourceRef.current = next;
      // Keep the file field valid while the editor is open, so Save still crops on submit.
      const input = inputRef.current;
      if (input) {
        const transfer = new DataTransfer();
        transfer.items.add(file);
        input.files = transfer.files;
      }
      cropRef.current = centerCrop;
      pendingRef.current = true;
      setSource(next);
      setApplied(null);
      setCrop(centerCrop);
      setNeedsApply(true);
      setEditorOpen(true);
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
  }

  async function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    setError(null);
    if (!file) {
      clearPhoto(false);
      return;
    }
    if (!isProjectPhotoType(file.type) || file.size > projectPhotoLimit) {
      restoreAppliedFile();
      setError(photoProblem);
      return;
    }
    try {
      await openPhotoFile(file);
    } catch {
      restoreAppliedFile();
      setError(photoProblem);
    }
  }

  // Re-open the saved photo in the crop editor so it can be cropped again.
  async function loadExistingPhoto() {
    if (!existingSrc || busy) return;
    setError(null);
    setBusy(true);
    try {
      const response = await fetch(existingSrc);
      if (!response.ok) throw new Error('The saved photo could not be loaded.');
      const blob = await response.blob();
      const type = blob.type.split(';')[0];
      if (!isProjectPhotoType(type)) throw new Error('The saved photo type is not supported.');
      if (blob.size > projectPhotoLimit) throw new Error('The saved photo is too large.');
      const file = new File([blob], `project-photo.${projectPhotoExtension[type]}`, { type });
      await openPhotoFile(file);
    } catch {
      setError(photoProblem);
    } finally {
      setBusy(false);
    }
  }

  const applyCrop = useCallback(async () => {
    const current = sourceRef.current;
    const node = frameRef.current;
    const width = node?.clientWidth ?? 0;
    const height = node?.clientHeight ?? 0;
    const input = inputRef.current;
    if (!current || !input || !width || !height) return false;
    const cropNow = clampCrop(cropRef.current, current, width, height);
    const base = current.file.name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'project-photo';
    let cropped: File | null = null;
    try {
      cropped = await cropToFile(current, cropNow, width, height, `${base}-crop.jpg`);
    } catch {
      return false;
    }
    if (!cropped) return false;
    const transfer = new DataTransfer();
    transfer.items.add(cropped);
    input.files = transfer.files;
    if (appliedRef.current) URL.revokeObjectURL(appliedRef.current.url);
    const next: Applied = { url: URL.createObjectURL(cropped), name: cropped.name, file: cropped, crop: cropNow };
    appliedRef.current = next;
    cropRef.current = cropNow;
    pendingRef.current = false;
    setCrop(cropNow);
    setApplied(next);
    setNeedsApply(false);
    setEditorOpen(false);
    setError(null);
    return true;
  }, []);

  // If someone submits before pressing Apply crop, crop the photo first, then submit.
  useEffect(() => {
    const form = inputRef.current?.form;
    if (!form) return;
    async function handleSubmit(event: SubmitEvent) {
      if (!pendingRef.current || applyingRef.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      applyingRef.current = true;
      pendingRef.current = false;
      setBusy(true);
      setError(null);
      let ok = false;
      try {
        ok = await applyCrop();
      } finally {
        applyingRef.current = false;
        setBusy(false);
      }
      if (ok) form!.requestSubmit();
      else {
        pendingRef.current = true;
        setEditorOpen(true);
        setError(cropProblem);
      }
    }
    form.addEventListener('submit', handleSubmit, true);
    return () => form.removeEventListener('submit', handleSubmit, true);
  }, [applyCrop]);

  async function onApplyClick() {
    if (busy) return;
    setBusy(true);
    setError(null);
    let ok = false;
    try {
      ok = await applyCrop();
    } finally {
      setBusy(false);
    }
    if (!ok) {
      pendingRef.current = true;
      setError(cropProblem);
    }
  }

  function onCancelCrop() {
    const previous = appliedRef.current;
    if (previous) {
      cropRef.current = previous.crop;
      pendingRef.current = false;
      setCrop(previous.crop);
      setNeedsApply(false);
      setEditorOpen(false);
      setError(null);
    } else {
      clearPhoto(true);
    }
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!source || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, origin: visibleRef.current };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !sourceRef.current) return;
    updateCrop({
      ...drag.origin,
      x: drag.origin.x + (event.clientX - drag.startX),
      y: drag.origin.y + (event.clientY - drag.startY)
    });
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  }

  function onZoom(event: ChangeEvent<HTMLInputElement>) {
    updateCrop({ ...visibleRef.current, zoom: Number(event.target.value) });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 30 : 10;
    const delta = event.key === 'ArrowLeft' ? { x: -step, y: 0 }
      : event.key === 'ArrowRight' ? { x: step, y: 0 }
      : event.key === 'ArrowUp' ? { x: 0, y: -step }
      : event.key === 'ArrowDown' ? { x: 0, y: step }
      : null;
    if (!delta) return;
    event.preventDefault();
    updateCrop({ ...visibleRef.current, x: visibleRef.current.x + delta.x, y: visibleRef.current.y + delta.y });
  }

  return <>
    <label>{label}
      <input ref={inputRef} name={name} type="file" accept={projectPhotoTypes.join(',')} required={required} onChange={onFileChange} />
    </label>
    {existingSrc && !source && !applied && <button type="button" className="button secondary" onClick={loadExistingPhoto} disabled={busy}>
      {busy ? 'Loading photo…' : 'Crop current photo'}
    </button>}
    {error && <p className="project-photo-error" role="alert">{error}</p>}
    {source && editorOpen && <div className="project-photo-crop">
      <div ref={frameRef} className="project-crop-frame" role="group" tabIndex={0}
        aria-label="Crop photo. Drag or use the arrow keys to move the photo. Use the zoom slider to zoom."
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag}
        onPointerCancel={endDrag} onKeyDown={onKeyDown}>
        <img src={source.url} alt="" draggable={false}
          style={{ transform: `translate(${visible.x}px, ${visible.y}px) scale(${visible.zoom})` }} />
        <span className="project-crop-grid" aria-hidden="true" />
      </div>
      <div className="project-crop-zoom">
        <label htmlFor={zoomId}>Zoom</label>
        <input id={zoomId} type="range" min={1} max={maxZoom} step={0.01} value={visible.zoom} onChange={onZoom} />
        <output htmlFor={zoomId}>{Math.round(visible.zoom * 100)}%</output>
      </div>
      <p className="muted">Drag the photo to move it inside the frame. It is cropped to 16:10 (1600 × 1000 pixels) for Today, project cards and the banner behind the project title. The banner shows the middle of the crop, so keep the main subject near the centre.</p>
      <div className="project-crop-actions">
        <button type="button" className="button" onClick={onApplyClick} disabled={busy}>{busy ? 'Applying crop…' : 'Apply crop'}</button>
        <button type="button" className="button secondary" onClick={onCancelCrop} disabled={busy}>
          {applied ? 'Keep applied crop' : 'Cancel'}
        </button>
      </div>
    </div>}
    {applied && !editorOpen && <div className="project-photo-cropped">
      <figure className="project-photo-preview"><img src={applied.url} alt="Cropped project photo preview" /></figure>
      <div className="project-crop-actions">
        <button type="button" className="button secondary" onClick={() => setEditorOpen(true)}>Adjust crop</button>
        <p className="muted">Cropped to 16:10 · 1600 × 1000 pixels. Ready to save.</p>
      </div>
    </div>}
  </>;
}
