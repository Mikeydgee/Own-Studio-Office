'use client';

import { ArrowRight, Check } from 'lucide-react';
import { DAYBOOK_PROJECTS, PROJECT_STAGES } from './data';
import { normalizeRoute, type DaybookRoute } from './routes';
import { PageHead, SectionTabs, TinyBar } from './ui';

export function ProjectsView({ tab, item, onTab, onSelect, onNavigate }: {
  tab: string;
  item: string | null;
  onTab: (tab: string) => void;
  onSelect: (id: string) => void;
  onNavigate: (patch: Partial<DaybookRoute>) => void;
}) {
  const selected = DAYBOOK_PROJECTS.find((project) => project.id === item) ?? DAYBOOK_PROJECTS[0];
  const stageColumns = ['Concept design', 'Detailed design', 'Procurement', 'Handover'].map((label) => ({
    label,
    stageIndex: PROJECT_STAGES.indexOf(label === 'Detailed design' ? 'Detail' : label === 'Concept design' ? 'Concept' : label) + 1,
    items: DAYBOOK_PROJECTS.filter((project) => project.stageLabel === label)
  }));

  return <div className="db-projects">
    <PageHead eyebrow="Studio projects" title="Projects" lede="Every job, from the first sketch to the final handover." />
    <SectionTabs view="projects" active={tab} onChange={onTab} />

    {tab === 'all' && <div className="db-split-grid db-projects-grid">
      <section className="db-project-list" aria-label="Projects">
        {DAYBOOK_PROJECTS.map((project) => <button
          key={project.id}
          type="button"
          className="db-project-pick"
          data-selected={selected.id === project.id || undefined}
          aria-current={selected.id === project.id ? 'true' : undefined}
          onClick={() => onSelect(project.id)}
        >
          <img src={project.image} alt="" loading="lazy" />
          <span className="db-project-pick-copy">
            <span className="db-need-kind">{project.type}<span aria-hidden="true"> · </span>{project.clientName}</span>
            <strong>{project.title}</strong>
            <small>{project.stageLabel} · {project.progress}% · {project.budget}</small>
          </span>
          <ArrowRight size={16} aria-hidden="true" />
        </button>)}
      </section>

      <article className="db-panel db-project-detail" aria-label={`${selected.title} overview`}>
        <div className="db-project-hero">
          <img src={selected.image} alt={selected.imageAlt} loading="lazy" />
          <div className="db-project-hero-caption">
            <span className="db-tag">{selected.type}</span>
            <span>{selected.location}</span>
          </div>
        </div>
        <div className="db-project-body">
          <div className="db-project-title-row">
            <div>
              <p className="db-eyebrow">{selected.clientName} · Started {selected.start}</p>
              <h3>{selected.title}<span className="db-period" aria-hidden="true" /></h3>
            </div>
            <span className="db-pill" data-tone="progress">{selected.stageLabel}</span>
          </div>
          <p className="db-detail">{selected.description}</p>

          <div className="db-progress-line">
            <div className="db-progress-label"><span>Project progress</span><strong>{selected.progress}%</strong></div>
            <TinyBar value={selected.progress} tone="clay" label={`${selected.progress}% complete`} />
          </div>

          <ol className="db-stage-pipeline" aria-label="Project stages">
            {PROJECT_STAGES.map((stage, index) => {
              const state = index < selected.stageIndex ? 'done' : index === selected.stageIndex ? 'current' : 'todo';
              return <li key={stage} data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
                <span className="db-stage-dot" aria-hidden="true">{state === 'done' ? <Check size={12} strokeWidth={2} /> : index + 1}</span>
                <span>{stage}</span>
              </li>;
            })}
          </ol>

          <dl className="db-points db-points--four">
            {selected.facts.map((fact) => <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>)}
          </dl>

          <div className="db-project-cols">
            <section>
              <h4>Rooms</h4>
              <p className="db-project-rooms">{selected.rooms.join(' · ')}</p>
              <h4>Team</h4>
              <ul className="db-team-list">
                {selected.team.map((member) => <li key={member.name}>
                  <strong>{member.name}</strong>
                  <small>{member.role}</small>
                </li>)}
              </ul>
            </section>
            <section>
              <h4>Recent activity</h4>
              <ul className="db-activity-list">
                {selected.activity.map((entry) => <li key={`${entry.when}-${entry.text}`}>
                  <time>{entry.when}</time>
                  <p>{entry.text}</p>
                </li>)}
              </ul>
            </section>
          </div>

          <p className="db-project-next"><span className="db-label">Next step</span>{selected.nextStep}</p>
          <p className="db-review-more">
            <button type="button" className="db-link" onClick={() => onNavigate({ view: 'clients', tab: 'clients', item: selected.clientId })}>
              Open {selected.clientName}’s timeline <ArrowRight size={14} aria-hidden="true" />
            </button>
          </p>
        </div>
      </article>
    </div>}

    {tab === 'stages' && <div className="db-stage-board" role="list" aria-label="Projects by stage">
      {stageColumns.map((column) => <section key={column.label} className="db-stage-column" role="listitem" aria-label={column.label}>
        <header>
          <h3>{column.label}</h3>
          <small>Stage {column.stageIndex} of {PROJECT_STAGES.length}</small>
        </header>
        {column.items.length === 0
          ? <p className="db-stage-empty">No projects at this stage yet.</p>
          : column.items.map((project) => <button
            key={project.id}
            type="button"
            className="db-stage-card"
            onClick={() => onNavigate(normalizeRoute({ view: 'projects', tab: 'all', item: project.id }))}
          >
            <img src={project.image} alt="" loading="lazy" />
            <span>
              <strong>{project.title}</strong>
              <small>{project.clientName} · {project.progress}% complete</small>
              <TinyBar value={project.progress} tone="clay" />
            </span>
          </button>)}
      </section>)}
    </div>}
  </div>;
}
