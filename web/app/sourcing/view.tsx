'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, ExternalLink, Image as ImageIcon, Plus, RefreshCw, Share2 } from 'lucide-react';
import {
  buyingGroups, formatSourcingDate, formatSourcingLine, formatSourcingQuantity, formatSourcingTotal,
  procurementFilterItems, procurementSummary, procurementTotalsHelp, sourcingDecisionFlag, sourcingDeliveryUnconfirmed,
  sourcingFilterLabels, sourcingHref, sourcingLateReason, sourcingMissingDetails, sourcingNextStep,
  sourcingStatusLabel, sourcingStatusTone, type SourcingDecisionOption, type SourcingFilter, type SourcingItem,
  type SourcingPanel, type SourcingProject
} from '../../lib/sourcing';
import { RefreshWorkspace } from '../refresh-workspace';
import { AddSourcingForm } from './add-form';
import { SourcingDialog } from './dialog-shell';
import { ItemDialog } from './item-dialogs';
import { sourcingNoticeRole, sourcingNotices } from './notices';
import { ShareDialog } from './share-form';
import styles from './sourcing.module.css';

export interface SourcingErrors {
  projects?: boolean;
  items?: boolean;
  decisions?: boolean;
  links?: boolean;
}

type DecisionLike = Pick<SourcingDecisionOption, 'id' | 'title' | 'status'>;

function ItemCard({ item, decision, today, filter, focus, owner }: {
  item: SourcingItem; decision: DecisionLike | null | undefined; today: string;
  filter: SourcingFilter; focus?: string; owner: boolean;
}) {
  const next = sourcingNextStep(item, decision);
  const lateReason = sourcingLateReason(item, today);
  const unconfirmed = sourcingDeliveryUnconfirmed(item);
  const flag = sourcingDecisionFlag(item, decision);
  const missing = sourcingMissingDetails(item);
  const flagChip = flag && next.key !== 'decision';
  const hasChips = Boolean(lateReason) || unconfirmed || Boolean(flagChip) || missing.length > 0;
  const itemHref = (panel: SourcingPanel) => sourcingHref({ project: focus, filter, item: item.id, panel });
  const showPrimary = Boolean(next.label) && !next.href && Boolean(next.panel) && next.label !== 'Open item';

  return <li className={styles.item} id={`item-${item.id}`} data-late={lateReason ? true : undefined}>
    {item.image_url
      ? <img className={styles.image} src={item.image_url} alt="" loading="lazy" referrerPolicy="no-referrer" />
      : <span className={styles.imageFallback}><ImageIcon size={20} aria-hidden /></span>}
    <div className={styles.itemBody}>
      <div className={styles.itemTop}>
        <span className="status" data-status={sourcingStatusTone(item.status)}>{sourcingStatusLabel[item.status]}</span>
        <span className={styles.roomTag}>{item.room}</span>
      </div>
      <a className={styles.itemTitle} href={item.url} target="_blank" rel="noreferrer">
        {item.title}<ExternalLink size={12} aria-hidden />
      </a>
      <p className={styles.meta}>{[
        item.supplier ?? 'Supplier to confirm',
        formatSourcingQuantity(item),
        item.finish ? `Finish ${item.finish}` : 'Finish to confirm',
        item.lead_time ? `Lead ${item.lead_time}` : null
      ].filter(Boolean).join(' · ')}</p>
      <p className={styles.meta}>Line total {formatSourcingLine(item)} · Needed {formatSourcingDate(item.needed_on)} · Expected {formatSourcingDate(item.expected_on)}</p>
      {hasChips && <div className={styles.chips}>
        {lateReason && <span className={styles.chip} data-tone="failed"><strong>Late:</strong> {lateReason}</span>}
        {unconfirmed && <span className={styles.chip} data-tone="review">
          <strong>Delivery not confirmed:</strong> The supplier has not confirmed a delivery date yet.
        </span>}
        {flagChip && flag && <span className={styles.chip} data-tone={flag.state === 'open' || flag.state === 'unavailable' ? 'review' : 'failed'}>
          {flag.label}
        </span>}
        {missing.map((detail) => <span className={styles.chip} data-tone="muted" key={detail.key}>{detail.label}</span>)}
      </div>}
      <div className={styles.nextStepRow} data-tone={next.tone}>
        <p className={styles.nextStepText}><strong>Next:</strong> {next.text}</p>
        <div className={styles.cardActions}>
          {next.label && next.href && <a className="button" href={next.href}>{next.label} <ArrowRight size={13} aria-hidden /></a>}
          {showPrimary && next.panel && <Link className="button" href={itemHref(next.panel)} scroll={false} prefetch={false} aria-haspopup="dialog">
            {next.label} <ArrowRight size={13} aria-hidden />
          </Link>}
          <Link className="text-link" href={itemHref('details')} scroll={false} prefetch={false} aria-haspopup="dialog">Open item</Link>
          {owner && <Link className="text-link" href={itemHref('void')} scroll={false} prefetch={false} aria-haspopup="dialog">Void</Link>}
        </div>
      </div>
    </div>
  </li>;
}

export function SourcingView({ projects, items, decisions, links, owner, notice, focus, filter, openItemId, panel, today, errors }: {
  projects: SourcingProject[];
  items: SourcingItem[];
  decisions: SourcingDecisionOption[];
  links: { project_id: string; expires_at: string }[];
  owner: boolean;
  notice?: string;
  focus?: string;
  filter: SourcingFilter;
  openItemId?: string;
  panel?: SourcingPanel | null;
  today: string;
  errors: SourcingErrors;
}) {
  const router = useRouter();
  const close = () => router.push(sourcingHref({ project: focus, filter }), { scroll: false });
  const projectName = (id: string) => projects.find((project) => project.id === id)?.title ?? 'Project';
  const decisionFor = (item: SourcingItem): DecisionLike | null | undefined =>
    item.decision_id ? (decisions.find((row) => row.id === item.decision_id) ?? null) : undefined;

  const active = items.filter((item) => !item.voided_at && (!focus || item.project_id === focus));
  const visible = procurementFilterItems(active, filter, today);
  const summary = procurementSummary(active, today);
  const committedCount = procurementFilterItems(active, 'committed', today).length;
  const groups = buyingGroups(visible);
  const activeLinks = new Map(links.map((link) => [link.project_id, link.expires_at]));
  const voidedItems = items.filter((item) => item.voided_at && (!focus || item.project_id === focus));
  const projectTitle = new Map(projects.map((project) => [project.id, project.title]));

  const boardIds = [...new Set(visible.map((item) => item.project_id))];
  const boards = boardIds.map((id) => ({
    id,
    title: projectTitle.get(id) ?? 'Project',
    items: visible.filter((item) => item.project_id === id)
  }));

  const openItem = openItemId ? items.find((item) => item.id === openItemId) : undefined;
  const shareProjectId = openItemId ?? focus;
  const focusProject = shareProjectId
    ? (projects.find((project) => project.id === shareProjectId) ?? { id: shareProjectId, title: 'Project' })
    : undefined;

  const summaryValue = (key: (typeof procurementTotalsHelp)[number]['key']) => {
    if (key === 'open') return String(summary.open);
    if (key === 'late') return String(summary.late);
    if (key === 'unconfirmed') return String(summary.unconfirmed);
    return formatSourcingTotal(summary.committedPence, summary.committedUnpriced);
  };

  return <>
    <RefreshWorkspace />
    <header className="page-heading">
      <div>
        <p className="eyebrow">Procurement</p>
        <h1>Furniture and finishes<span className="period">.</span></h1>
        <p>Plan quantities, samples, orders and delivery. See what needs a person first, then what is ready to buy.</p>
      </div>
      <div className={styles.topActions}>
        <Link className="button" href={sourcingHref({ project: focus, filter, panel: 'add' })}
          scroll={false} prefetch={false} aria-haspopup="dialog">
          <Plus size={16} aria-hidden /> Add product
        </Link>
      </div>
    </header>

    {focus && <div className={styles.contextBar}>
      <span><strong>Showing project:</strong> {projectName(focus)}</span>
      <Link className="text-link" href={sourcingHref({ filter })} scroll={false} prefetch={false}>Show all projects</Link>
    </div>}

    {notice && Object.hasOwn(sourcingNotices, notice) && <p className="notice" role={sourcingNoticeRole(notice)}>
      {sourcingNotices[notice]}
    </p>}

    {errors.items && <div className={styles.alertRow} role="alert">
      <p className="notice">The procurement schedule could not be loaded. Nothing below is current.</p>
      <button type="button" className="button secondary" onClick={() => router.refresh()}>
        <RefreshCw size={14} aria-hidden /> Refresh
      </button>
    </div>}
    {!errors.items && errors.projects && <p className="notice" role="alert">
      Project names could not be loaded. Boards are grouped by project reference.
    </p>}
    {errors.decisions && <p className="notice" role="alert">
      Decision links could not be checked. Items linked to a client decision cannot be ordered until the decisions load.
    </p>}
    {owner && errors.links && <p className="notice" role="alert">
      Share link state could not be loaded. Open a board’s share dialog for details.
    </p>}

    {!errors.items && <>
      <section className={styles.summary} aria-label="Procurement totals">
        {procurementTotalsHelp.map((rule) => {
          const isActive = filter === rule.key;
          const tone = rule.key === 'late' && summary.late ? 'failed'
            : rule.key === 'unconfirmed' && summary.unconfirmed ? 'review' : undefined;
          const detail = rule.key === 'committed'
            ? `${committedCount} ${committedCount === 1 ? 'item' : 'items'} · ${rule.short}`
            : rule.short;
          return <Link key={rule.key} className={styles.summaryTile} data-tone={tone} data-active={isActive || undefined}
            aria-current={isActive ? 'true' : undefined}
            href={sourcingHref({ project: focus, filter: isActive ? 'all' : rule.key })} scroll={false} prefetch={false}>
            <small>{rule.label}</small>
            <strong>{summaryValue(rule.key)}</strong>
            <em>{detail}</em>
          </Link>;
        })}
      </section>

      <div className={styles.summaryFoot}>
        <details className={styles.totalsHelp}>
          <summary>What these totals count</summary>
          <ul>
            {procurementTotalsHelp.map((rule) => <li key={rule.key}><strong>{rule.label}:</strong> {rule.rule}</li>)}
          </ul>
        </details>
        {filter !== 'all' && <p className={styles.filterBanner} role="status">
          Showing <strong>{sourcingFilterLabels[filter].toLowerCase()}</strong> · {visible.length} {visible.length === 1 ? 'item' : 'items'}.
          {' '}<Link className="text-link" href={sourcingHref({ project: focus })} scroll={false} prefetch={false}>Clear filter</Link>
        </p>}
      </div>

      {boards.length === 0
        ? <section className="panel"><div className="empty">
          <h2>{focus && active.length === 0 ? 'No items on this project yet.' : active.length === 0 ? 'No products yet.' : `No items match ${sourcingFilterLabels[filter].toLowerCase()}.`}</h2>
          {active.length === 0
            ? <p>{focus ? 'Add the first product for this project.' : 'Add the first product link. It will appear here under its project and room.'}</p>
            : <p>Change the filter or clear it to see the rest of the schedule.</p>}
          <div className={styles.emptyActions}>
            {active.length === 0
              ? <Link className="button" href={sourcingHref({ project: focus, filter, panel: 'add' })} scroll={false} prefetch={false} aria-haspopup="dialog">
                <Plus size={15} aria-hidden /> Add product
              </Link>
              : <Link className="button secondary" href={sourcingHref({ project: focus })} scroll={false} prefetch={false}>Clear filter</Link>}
            {focus && <Link className="text-link" href={sourcingHref({ filter })} scroll={false} prefetch={false}>Show all projects</Link>}
          </div>
        </div></section>
        : boards.map((board) => <section className="panel" id={`project-${board.id}`} key={board.id}>
          <div className="panel-heading">
            <div><p className="eyebrow">Procurement schedule</p><h2>{board.title}</h2></div>
            <div className={styles.boardActions}>
              <span className="status">{board.items.length} {board.items.length === 1 ? 'item' : 'items'}</span>
              <Link className="text-link" href={`/projects/${board.id}`} prefetch={false}>Open project</Link>
              {owner && <Link className="button secondary" href={sourcingHref({ project: focus, filter, item: board.id, panel: 'share' })}
                scroll={false} prefetch={false} aria-haspopup="dialog">
                <Share2 size={14} aria-hidden /> {activeLinks.has(board.id) ? 'Share link active' : 'Share link'}
              </Link>}
            </div>
          </div>
          <div className="project-card-body">
            {[...new Set(board.items.map((item) => item.room))].map((room) => <div className={styles.room} key={room}>
              <h3>{room}</h3>
              <ul className={styles.items}>
                {board.items.filter((item) => item.room === room).map((item) =>
                  <ItemCard item={item} decision={decisionFor(item)} today={today} filter={filter} focus={focus} owner={owner} key={item.id} />)}
              </ul>
            </div>)}
          </div>
        </section>)}

      {groups.length > 0 && <section className="panel" id="buying">
        <div className="panel-heading">
          <div><p className="eyebrow">Buying view</p><h2>By supplier</h2></div>
          <span className="status">{groups.length} {groups.length === 1 ? 'supplier' : 'suppliers'}</span>
        </div>
        <div className="project-card-body">
          {groups.map((group) => <div className={styles.buyingGroup} key={group.supplier}>
            <div className={styles.buyingHead}>
              <h3>{group.supplier}</h3>
              <strong>{formatSourcingTotal(group.totalPence, group.unpriced)}</strong>
            </div>
            <ul className={styles.buyingList}>
              {group.items.map((item) => {
                const next = sourcingNextStep(item, decisionFor(item));
                return <li key={item.id}>
                  <div>
                    <Link className={styles.buyingTitle} href={sourcingHref({ project: focus, filter, item: item.id, panel: 'details' })}
                      scroll={false} prefetch={false} aria-haspopup="dialog">{item.title}</Link>
                    <small>{projectTitle.get(item.project_id) ?? 'Project'} · {item.room} · {formatSourcingQuantity(item)}</small>
                    <small><strong>Next:</strong> {next.label || next.text}</small>
                  </div>
                  <div>
                    <small>Needed {formatSourcingDate(item.needed_on)}</small>
                    <small>Expected {formatSourcingDate(item.expected_on)}</small>
                  </div>
                  <span className="status" data-status={sourcingStatusTone(item.status)}>{sourcingStatusLabel[item.status]}</span>
                  <div className={styles.buyingAmount}>
                    <strong>{formatSourcingLine(item)}</strong>
                    <small>{item.finish ? `Finish ${item.finish}` : 'Finish to confirm'}</small>
                  </div>
                </li>;
              })}
            </ul>
          </div>)}
        </div>
      </section>}

      {owner && voidedItems.length > 0 && <details className={`panel ${styles.voided}`} id="voided">
        <summary>Voided items ({voidedItems.length})</summary>
        <div className="project-card-body">
          <ul className={styles.voidedList}>
            {voidedItems.map((item) => <li key={item.id}>
              <strong>{item.title}</strong>
              <span>{projectTitle.get(item.project_id) ?? 'Project'} · {item.room}</span>
              <small>{item.void_reason}</small>
              <Link className="text-link" href={sourcingHref({ project: focus, filter, item: item.id, panel: 'details' })}
                scroll={false} prefetch={false} aria-haspopup="dialog">View record</Link>
            </li>)}
          </ul>
        </div>
      </details>}
    </>}

    {panel === 'add' && <SourcingDialog key="add-dialog" id="sourcing-add-dialog" titleId="sourcing-add-title"
      eyebrow="Procurement" title="Add a product" onClose={close} wide>
      <AddSourcingForm projects={projects}
        decisions={decisions.filter((decision) => decision.status === 'open' || decision.status === 'approved')}
        defaultProject={focus} filter={filter} projectsUnavailable={errors.projects}
        decisionsUnavailable={errors.decisions} onClose={close} />
    </SourcingDialog>}

    {panel === 'share' && (focusProject
      ? (owner
        ? <ShareDialog key={`share-${focusProject.id}`} project={focusProject} activeExpiresAt={activeLinks.get(focusProject.id)}
          items={items.filter((item) => item.project_id === focusProject.id)} linksUnavailable={errors.links} onClose={close} />
        : <SourcingDialog key="share-denied" titleId="sourcing-share-denied-title" eyebrow="Owner only" title="Share link" onClose={close}>
          <p className={styles.ownerNote}>Only the studio owner manages client share links. Ask the owner if a link is needed.</p>
          <div className={styles.dialogActions}><button type="button" className="button secondary" onClick={close}>Close</button></div>
        </SourcingDialog>)
      : <SourcingDialog key="share-missing" titleId="sourcing-share-missing-title" eyebrow="Client share link" title="Choose a project" onClose={close}>
        <p className="muted">Open a project board and choose Share link to manage its client link.</p>
        <div className={styles.dialogActions}><button type="button" className="button secondary" onClick={close}>Close</button></div>
      </SourcingDialog>)}

    {panel && panel !== 'add' && panel !== 'share' && (openItem
      ? <ItemDialog key={`${openItem.id}:${panel}`} item={openItem} panel={panel} decisions={decisions}
        decisionsUnavailable={Boolean(errors.decisions)} owner={owner} notice={notice} today={today}
        filter={filter} focus={focus} onClose={close} />
      : <SourcingDialog key="missing-item" id="sourcing-missing-dialog" titleId="sourcing-missing-title"
        eyebrow="Procurement" title="Item not found" onClose={close}>
        <p className="muted">This item could not be found. It may have been voided or removed. Close this dialog to see the current schedule.</p>
        <div className={styles.dialogActions}><button type="button" className="button secondary" onClick={close}>Close</button></div>
      </SourcingDialog>)}
  </>;
}
