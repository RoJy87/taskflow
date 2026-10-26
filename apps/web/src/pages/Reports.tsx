import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { queries } from '../lib/queries';
import { Spinner, cn } from '../components/ui';
import { formatDate } from '../lib/format';

export function ReportsPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const projects = useQuery({ queryKey: ['projects', orgId], queryFn: () => queries.projects(orgId!), enabled: Boolean(orgId) });
  const [projectId, setProjectId] = useState<string>('');

  const summary = useQuery({ queryKey: ['report-summary', orgId, projectId], queryFn: () => queries.reports.summary(orgId!, projectId || undefined) });
  const byStatus = useQuery({ queryKey: ['report-status', orgId, projectId], queryFn: () => queries.reports.byStatus(orgId!, projectId || undefined) });
  const byAssignee = useQuery({ queryKey: ['report-assignee', orgId, projectId], queryFn: () => queries.reports.byAssignee(orgId!, projectId || undefined) });
  const cycle = useQuery({ queryKey: ['report-cycle', orgId, projectId], queryFn: () => queries.reports.cycleTime(orgId!, projectId || undefined) });
  const throughput = useQuery({ queryKey: ['report-throughput', orgId, projectId], queryFn: () => queries.reports.throughput(orgId!, projectId || undefined) });

  const maxThroughput = Math.max(1, ...(throughput.data ?? []).map((row) => Math.max(row.completed, row.created)));

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold">Reports</h1>
          <p className="text-xs text-muted">Project health across statuses, people and time.</p>
        </div>
        <select className="input w-56" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
          <option value="">All projects</option>
          {projects.data?.items.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select>
      </div>

      {summary.isLoading ? <Spinner /> : (
        <>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              { label: 'Total', value: summary.data?.total ?? 0 },
              { label: 'Open', value: summary.data?.open ?? 0 },
              { label: 'Done', value: summary.data?.done ?? 0 },
              { label: 'Overdue', value: summary.data?.overdue ?? 0 },
              { label: 'Unassigned', value: summary.data?.unassigned ?? 0 },
              { label: 'Done points', value: summary.data?.completedPoints ?? 0 },
            ].map((card) => (
              <div key={card.label} className="card p-3">
                <p className="text-[11px] uppercase tracking-wide text-muted">{card.label}</p>
                <p className="text-xl font-semibold">{card.value}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <div className="card p-4">
              <p className="mb-3 text-xs font-semibold text-muted">Tasks by status</p>
              <div className="space-y-2">
                {byStatus.data?.map((row) => {
                  const max = Math.max(1, ...(byStatus.data ?? []).map((item) => item.count));
                  return (
                    <div key={row.name} className="flex items-center gap-2 text-xs">
                      <span className="w-24 shrink-0 truncate">{row.name}</span>
                      <div className="h-3 flex-1 overflow-hidden rounded bg-surface-2">
                        <div className="h-full rounded" style={{ width: `${(row.count / max) * 100}%`, background: row.color }} />
                      </div>
                      <span className="w-8 text-right text-muted">{row.count}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="card p-4">
              <p className="mb-3 text-xs font-semibold text-muted">Cycle time</p>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div><p className="text-[11px] text-muted">Average</p><p className="text-lg font-semibold">{cycle.data?.averageDays ?? '—'}d</p></div>
                <div><p className="text-[11px] text-muted">Median</p><p className="text-lg font-semibold">{cycle.data?.medianDays ?? '—'}d</p></div>
                <div><p className="text-[11px] text-muted">p90</p><p className="text-lg font-semibold">{cycle.data?.p90Days ?? '—'}d</p></div>
              </div>
              <p className="mt-3 text-[11px] text-muted">{cycle.data?.completedTasks ?? 0} completed tasks included.</p>

              <p className="mb-2 mt-4 text-xs font-semibold text-muted">Throughput (8 weeks)</p>
              <div className="flex h-20 items-end gap-1">
                {throughput.data?.map((row) => (
                  <div key={row.week} className="flex flex-1 flex-col items-center gap-0.5" title={`${formatDate(row.week)}: +${row.created} / -${row.completed}`}>
                    <div className="flex w-full items-end justify-center gap-0.5">
                      <div className="w-1/2 rounded-t bg-emerald-500/70" style={{ height: `${(row.completed / maxThroughput) * 64}px` }} />
                      <div className="w-1/2 rounded-t bg-sky-500/40" style={{ height: `${(row.created / maxThroughput) * 64}px` }} />
                    </div>
                    <span className="text-[8px] text-muted">{row.week.slice(5)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="card overflow-hidden">
            <p className="border-b border-border px-4 py-2 text-xs font-semibold text-muted">Tasks by assignee</p>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase text-muted">
                  <th className="px-4 py-1.5">Person</th>
                  <th className="px-4 py-1.5">Total</th>
                  <th className="px-4 py-1.5">Done</th>
                  <th className="px-4 py-1.5">Points</th>
                  <th className="px-4 py-1.5">Completion</th>
                </tr>
              </thead>
              <tbody>
                {byAssignee.data?.map((row) => (
                  <tr key={row.userId ?? 'none'} className="border-b border-border last:border-0">
                    <td className="px-4 py-1.5">{row.name}</td>
                    <td className="px-4 py-1.5">{row.total}</td>
                    <td className="px-4 py-1.5">{row.done}</td>
                    <td className="px-4 py-1.5">{row.points}</td>
                    <td className="px-4 py-1.5">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-24 overflow-hidden rounded bg-surface-2">
                          <div className={cn('h-full rounded', row.completionRate > 60 ? 'bg-emerald-500' : row.completionRate > 30 ? 'bg-amber-500' : 'bg-red-500')} style={{ width: `${row.completionRate}%` }} />
                        </div>
                        <span className="text-xs text-muted">{row.completionRate}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
