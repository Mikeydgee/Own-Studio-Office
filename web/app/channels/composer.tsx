'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { FileText } from 'lucide-react';
import {
  messageFileCount, messageFileLimit, messageMediaTypes, mediaTypeForUpload, type ChannelUploadTicket
} from '../../lib/channel-media';
import { discardPreparedUploads, postChannelMessage, prepareChannelUploads } from './actions';

const problems: Record<string, string> = {
  sent: 'Message posted.',
  empty: 'Write a message or attach a file.',
  invalid: 'The message contains characters that are not allowed.',
  long: 'Keep the message to 8,000 characters or fewer.',
  toomany: `Attach up to ${messageFileCount} files to one message.`,
  toolarge: 'Each file must be 25 MB or smaller.',
  badfile: 'Use an image, document or video file: PNG, JPEG, WebP, GIF, PDF, Word, text, MP4, WebM or MOV.',
  upload: 'The files could not be uploaded. Try again.',
  failed: 'The message could not be saved. Try again.',
  denied: 'This channel is not available for your account.'
};

/**
 * Browser composer. Files go straight from the browser to site storage with a
 * short signed upload URL, then the Desk checks them and saves the message. A
 * 25 MB video therefore does not pass through the Vercel function body limit.
 */
export function ChannelComposer({ channelId, slug, kind, agentName, supabaseUrl, publishableKey }: {
  channelId: string;
  slug: string;
  kind: 'team' | 'agent';
  agentName: string;
  supabaseUrl?: string;
  publishableKey?: string;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function discard(channel: string, paths: string[]) {
    if (paths.length) await discardPreparedUploads({ channel, paths }).catch(() => undefined);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const body = String(new FormData(form).get('body') ?? '').trim();
    const files = Array.from(fileRef.current?.files ?? []).filter((file) => file.size > 0);
    if (files.length > messageFileCount) { setProblem(problems.toomany); return; }
    for (const file of files) {
      if (file.size > messageFileLimit) { setProblem(problems.toolarge); return; }
      if (!mediaTypeForUpload(file.name, file.type)) { setProblem(problems.badfile); return; }
    }
    if (!body && !files.length) { setProblem(problems.empty); return; }

    setBusy(true);
    setProblem(null);
    let tickets: ChannelUploadTicket[] = [];
    const uploaded: string[] = [];
    try {
      if (files.length) {
        const prepared = await prepareChannelUploads({
          channel: channelId,
          files: files.map((file) => ({ name: file.name, type: file.type, size: file.size }))
        });
        if (!prepared.ok) {
          setProblem(problems[prepared.notice] ?? problems.upload);
          return;
        }
        tickets = prepared.tickets ?? [];
        if (tickets.length !== files.length) throw new Error('Upload tickets do not match the files');
        for (const [index, ticket] of tickets.entries()) {
          const headers: Record<string, string> = {
            'content-type': ticket.media_type, 'cache-control': '0', 'x-upsert': 'false'
          };
          if (publishableKey && supabaseUrl) {
            headers.apikey = publishableKey;
            headers.authorization = `Bearer ${publishableKey}`;
          }
          const response = await fetch(ticket.signedUrl, { method: 'PUT', headers, body: files[index] });
          if (!response.ok) throw new Error('Direct upload failed');
          uploaded.push(ticket.path);
        }
      }

      const data = new FormData();
      data.set('channel', channelId);
      data.set('slug', slug);
      data.set('body', body);
      if (tickets.length) {
        data.set('uploads', JSON.stringify(tickets.map((ticket) => ({
          path: ticket.path, name: ticket.name, media_type: ticket.media_type, bytes: ticket.bytes
        }))));
      }
      const result = await postChannelMessage(data);
      if (!result.ok) {
        await discard(channelId, tickets.map((ticket) => ticket.path));
        setProblem(problems[result.notice] ?? problems.failed);
        return;
      }
      form.reset();
      if (fileRef.current) fileRef.current.value = '';
      router.replace(`/channels?channel=${result.slug ?? slug}&notice=sent`);
      router.refresh();
    } catch {
      await discard(channelId, tickets.map((ticket) => ticket.path));
      setProblem(problems.upload);
    } finally {
      setBusy(false);
    }
  }

  return <form ref={formRef} onSubmit={submit} className="stack channel-composer" noValidate>
    <input type="hidden" name="channel" value={channelId} />
    <input type="hidden" name="slug" value={slug} />
    <label>Message {kind === 'team' ? 'the studio team' : agentName}
      <textarea name="body" rows={3} maxLength={8000} disabled={busy}
        placeholder={kind === 'team' ? 'Ask the team or mention an agent with @name…' : `Write to ${agentName}…`} />
    </label>
    <label className="channel-file-input">
      <FileText size={15} aria-hidden /> Attach images, documents or videos
      <input ref={fileRef} type="file" name="files" multiple accept={messageMediaTypes.join(',')} disabled={busy} />
      <small className="muted">Up to {messageFileCount} files, 25 MB each. Files upload directly from your browser to site storage and open from this chat.</small>
    </label>
    {problem && <p className="notice" role="alert">{problem}</p>}
    <button className="button" disabled={busy}>{busy ? 'Sending…' : 'Send message'}</button>
  </form>;
}
