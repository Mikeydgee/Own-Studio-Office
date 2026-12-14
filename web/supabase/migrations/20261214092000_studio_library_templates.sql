-- Seed the 27 client email masters that John approved in the Own. studio
-- library review 01 (13 December 2026). The text comes from brand/emails and
-- matches the owner import button, so the send picker and the library agree.
-- An owner can revise a master later; its revision then needs a fresh approval.

with library (name, use_case, subject, body) as (values
  ('Studio letter', 'general', '{{topic}} · {{project}}', '{{greeting}} {{name}},

I’ve attached my letter about {{project}}.

{{next_step}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Welcome', 'enquiry_reply', 'Your first appointment · {{project}}', '{{greeting}} {{name}},

I’m looking forward to hearing what you’d like to change at {{project}}. Your welcome note is attached.

We’ll meet {{date}} at {{time}} at {{location}}. {{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Design brief', 'enquiry_reply', 'Your brief for review · {{project}}', '{{greeting}} {{name}},

I’ve put together a brief based on our conversation about {{project}}.

{{custom_wording}} Reply by {{reply_by}} with any changes, or let me know if the brief feels right.

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('eDesign room survey', 'general', 'Your eDesign room survey · {{project}}', '{{greeting}} {{name}},

The attached survey will help me understand the shape of your room and what you’d like to keep.

{{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Design proposal', 'project_update', 'Your design proposal · {{project}}', '{{greeting}} {{name}},

I’ve attached my proposal for {{project}}. It covers the design approach, what you’ll receive and the fees.

{{design_note}} {{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Commercial brief', 'enquiry_reply', 'Commercial brief for review · {{project}}', '{{greeting}} {{name}},

The attached brief brings together the needs of your team, your visitors and the building.

{{custom_wording}} Could you send any changes by {{reply_by}}?

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Concept board', 'project_update', 'Your concept board · {{project}}', '{{greeting}} {{name}},

I’ve attached the concept board for {{project}}. {{design_note}}

{{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Finishes schedule', 'project_update', 'Finishes schedule · {{revision}} · {{project}}', '{{greeting}} {{name}},

The schedule lists the finish for each location and shows which samples still need a decision.

{{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Shopping list', 'project_update', 'Your shopping list · {{project}}', '{{greeting}} {{name}},

Your shopping list is attached, with quantities, supplier references and indicative costs.

{{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Design approval', 'project_update', 'Decision requested · {{revision}} · {{project}}', '{{greeting}} {{name}},

Please review {{revision}} for {{project}}. The attachment sets out exactly what this decision covers.

Please reply by {{reply_by}} quoting {{revision}}. {{custom_wording}} Include any conditions with your decision.

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Meeting notes', 'consultation', 'Meeting notes · {{meeting_date}} · {{project}}', '{{greeting}} {{name}},

I’ve attached the notes from {{meeting_date}}, including the decisions we made and who’s following up.

{{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Site survey', 'project_update', 'Site survey notes · {{project}}', '{{greeting}} {{name}},

I’ve attached the dimensions and observations recorded at {{project}} on {{meeting_date}}.

{{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Project programme', 'project_update', 'Project programme · {{revision}} · {{project}}', '{{greeting}} {{name}},

The attached programme shows the order of work, key decisions and which dates depend on earlier tasks.

Please check when we’ll need access and let me know by {{reply_by}} if any of those dates are difficult.

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Project update', 'project_update', 'Progress update · {{project}}', '{{greeting}} {{name}},

{{progress_note}}

{{custom_wording}} {{next_step}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Change request', 'project_update', 'Change request {{reference}} · {{project}}', '{{greeting}} {{name}},

The attached request compares the proposed change with the original scope, including the effect on price and timing.

Please reply with {{reference}} and your decision by {{reply_by}}. {{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Drawing issue', 'project_update', 'Drawing issue · {{revision}} · {{project}}', '{{greeting}} {{name}},

The attached issue sheet lists the drawings, revisions for {{project}}, issued for {{issue_purpose}}.

{{file_instructions}} {{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Price enquiry', 'enquiry_reply', 'Request for quotation · {{reference}} · {{project}}', '{{greeting}} {{name}},

I’ve attached the specifications and quantities we need for {{project}}.

Please send your quotation by {{reply_by}}, showing delivery, fitting and tax separately. {{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Purchase order', 'project_update', 'Purchase order {{reference}} · {{project}}', '{{greeting}} {{name}},

Please find our purchase order for {{project}} attached. It includes the agreed items, prices and delivery instructions.

{{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Delivery check', 'project_update', 'Delivery record · {{reference}} · {{project}}', '{{greeting}} {{name}},

I’ve attached the delivery record against order {{reference}}, including the quantities received and their condition.

{{next_step}} {{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Snagging list', 'handover', 'Snagging list · {{revision}} · {{project}}', '{{greeting}} {{name}},

The attached list records the items to put right, who is responsible and the target dates.

{{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Project handover', 'handover', 'Your handover notes · {{project}}', '{{greeting}} {{name}},

Thank you for trusting us with {{project}}. I’ve attached your handover notes, including care information and any outstanding work.

{{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Quotation', 'quote', 'Quotation {{reference}} · {{project}}', '{{greeting}} {{name}},

I’ve attached quotation {{reference}} for {{amount}}, valid until {{valid_until}}.

{{contract_terms}} If you’d like to go ahead, reply quoting {{reference}} so we can agree the next steps.

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Invoice', 'payment', 'Invoice {{reference}} · {{project}}', '{{greeting}} {{name}},

Invoice {{reference}} for {{project}} is attached.

Please pay {{amount}} by {{due_date}} {{payment_terms}} and quote {{reference}}. {{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Credit note', 'payment', 'Credit note {{reference}} · {{project}}', '{{greeting}} {{name}},

I’ve attached credit note {{reference}} for {{amount}} against invoice {{invoice_ref}}.

{{credit_action}} {{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Payment receipt', 'payment', 'Receipt {{reference}} · {{project}}', '{{greeting}} {{name}},

Thank you. We received {{amount}} on {{payment_date}} towards invoice {{invoice_ref}}.

{{custom_wording}} The remaining balance on this invoice is {{balance}}.

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Account statement', 'payment', 'Statement to {{statement_date}} · {{project}}', '{{greeting}} {{name}},

The attached statement shows invoices, credits and payments recorded up to {{statement_date}}.

The closing balance is {{balance}}. {{custom_wording}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}'),
  ('Continuation sheet', 'general', 'Additional notes · {{reference}} · {{project}}', '{{greeting}} {{name}},

I’ve attached a continuation sheet for {{parent_document}}. Please keep the two documents together.

{{next_step}}

Attachment · {{attachment_name}}

{{sign_off}},
{{sender}}')
), created as (
  insert into public.studio_email_templates (name, use_case, status, version)
  select l.name, l.use_case, 'approved', 1
  from library l
  where not exists (select 1 from public.studio_email_templates t where t.name = l.name)
  returning id, name
)
insert into public.studio_email_template_revisions
  (template_id, revision, subject, body, change_note, status, approved_at)
select c.id, 1, l.subject, l.body,
  'Own. studio library review 01, approved 13 December 2026.', 'approved', now()
from created c join library l on l.name = c.name;
