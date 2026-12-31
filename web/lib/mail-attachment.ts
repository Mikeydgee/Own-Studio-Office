export interface AttachmentMail {
  document_id?: string | null;
  quote_document_id?: string | null;
}

export interface AttachmentLookup {
  document(id: string): Promise<{ storage_path: string; number: string } | null>;
  quote(id: string): Promise<{ storage_path: string; version: number } | null>;
  download(path: string): Promise<ArrayBuffer | null>;
}

export interface MailAttachment {
  filename: string;
  content: string;
}

/** Reads the stored file that the queue row points at and turns it into the
 * exact attachment the provider receives. The same bytes are what the studio
 * filed, so a missing or unreadable file stops the send instead of sending a
 * broken promise. */
export async function mailAttachment(mail: AttachmentMail, lookup: AttachmentLookup): Promise<MailAttachment[] | undefined> {
  if (mail.document_id) {
    const document = await lookup.document(mail.document_id);
    if (!document) throw new Error('Issued document unavailable');
    const bytes = await lookup.download(document.storage_path);
    if (!bytes) throw new Error('Issued document could not be read');
    return [{ filename: `${document.number}.pdf`, content: Buffer.from(bytes).toString('base64') }];
  }
  if (mail.quote_document_id) {
    const document = await lookup.quote(mail.quote_document_id);
    if (!document) throw new Error('Quote document unavailable');
    const bytes = await lookup.download(document.storage_path);
    if (!bytes) throw new Error('Quote document could not be read');
    return [{ filename: `Own-quote-v${document.version}.pdf`, content: Buffer.from(bytes).toString('base64') }];
  }
  return undefined;
}
