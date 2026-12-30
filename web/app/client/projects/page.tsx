import Link from 'next/link';
import { AuthShell } from '../../auth-shell';
import { clientViewerSession } from './access';
import { stableClientPath } from '../../../lib/client-viewer';
import { leaveClientViewer } from '../sign-in/actions';

export const dynamic = 'force-dynamic';

export default async function ClientProjects() {
  const db = await clientViewerSession();
  const { data, error } = await db.rpc('studio_client_viewer_list');
  const projects = (data ?? []) as { title: string; project_id: string }[];
  return <AuthShell>
    <p className="eyebrow">Own. Interior Design</p>
    <h1>Your projects</h1>
    {error ? <p role="alert" className="notice">Project access couldn’t be checked. Try again later.</p>
      : projects.length ? <ul className="enquiry-list">{projects.map((project) => <li key={project.project_id}>
        <Link className="enquiry-row" href={stableClientPath(project.project_id)}>{project.title}</Link>
      </li>)}</ul>
      : <p>No projects are shared with this account. Contact the studio if you expected to see one here.</p>}
    <form action={leaveClientViewer}><button className="button secondary">Sign out</button></form>
  </AuthShell>;
}
