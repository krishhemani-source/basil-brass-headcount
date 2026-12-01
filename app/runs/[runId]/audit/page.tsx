// The link at the bottom of every final report points here (full audit view arrives in M5).
import RunView from '../RunView';

export default async function AuditPage({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  return <RunView runId={runId} audit />;
}
