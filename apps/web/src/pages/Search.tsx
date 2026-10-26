import { useQuery } from '@tanstack/react-query';
import { Search as SearchIcon } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { Highlighted } from '../components/Markdown';
import { Badge, Button, Spinner } from '../components/ui';
import { relativeTime } from '../lib/format';

interface SearchResponse {
  tasks: Array<{ id: string; key: string; title: string; statusId: string; priority: string; headline: string; updatedAt: string }>;
  comments: Array<{ id: string; taskId: string; taskKey: string; headline: string; authorId: string }>;
  total: number;
  page: number;
  pageSize: number;
}

const EXAMPLES = ['status:open assignee:me', 'priority:high,urgent -status:done', 'label:bug due:overdue', 'created:>-7d'];

export function SearchPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [submitted, setSubmitted] = useState(params.get('q') ?? '');
  const [page, setPage] = useState(1);

  const results = useQuery({
    queryKey: ['search', orgId, submitted, page],
    queryFn: () => api<SearchResponse>(`/organizations/${orgId}/search`, { params: { q: submitted, page, pageSize: 20 } }),
    enabled: Boolean(orgId) && submitted.trim().length > 0 });

  const run = (value: string) => {
    setSubmitted(value);
    setPage(1);
    setParams(value ? { q: value } : {});
  };

  return (
    <div className="mx-auto max-w-4xl space-y-3 p-4">
      <h1 className="text-lg font-semibold">Search</h1>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          run(query);
        }}
      >
        <div className="relative flex-1">
          <SearchIcon size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
          <input
            autoFocus
            className="input pl-8"
            placeholder="status:open assignee:me priority:high label:bug"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <Button type="submit">Search</Button>
      </form>

      <div className="flex flex-wrap gap-1">
        {EXAMPLES.map((example) => (
          <button key={example} className="chip hover:text-fg" onClick={() => { setQuery(example); run(example); }}>
            {example}
          </button>
        ))}
      </div>

      {results.isFetching ? <Spinner label="Searching…" /> : null}

      {submitted && results.data ? (
        <div className="space-y-3">
          <p className="text-xs text-muted">{results.data.total} result(s) for “{submitted}”</p>

          <div className="card divide-y divide-border">
            {results.data.tasks.map((task) => (
              <Link key={task.id} to={`/org/${orgId}/projects/unknown/tasks/${task.id}`} onClick={(event) => event.preventDefault()} className="block px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-muted">{task.key}</span>
                  <span className="text-sm"><Highlighted text={task.headline || task.title} /></span>
                  <span className="ml-auto text-[10px] text-muted">{relativeTime(task.updatedAt)}</span>
                </div>
              </Link>
            ))}
            {results.data.tasks.length === 0 ? <p className="px-3 py-6 text-center text-xs text-muted">No tasks matched.</p> : null}
          </div>

          {results.data.comments.length ? (
            <div className="card divide-y divide-border">
              <p className="px-3 py-1.5 text-[11px] font-semibold uppercase text-muted">In comments</p>
              {results.data.comments.map((comment) => (
                <div key={comment.id} className="px-3 py-2">
                  <div className="flex items-center gap-2 text-xs">
                    <Badge>{comment.taskKey}</Badge>
                    <span className="text-muted"><Highlighted text={comment.headline} /></span>
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          <div className="flex items-center justify-center gap-2">
            <Button variant="ghost" size="sm" disabled={page === 1} onClick={() => setPage((value) => value - 1)}>Prev</Button>
            <span className="text-xs text-muted">Page {results.data.page}</span>
            <Button variant="ghost" size="sm" disabled={results.data.tasks.length < results.data.pageSize} onClick={() => setPage((value) => value + 1)}>Next</Button>
          </div>
        </div>
      ) : null}

      {!submitted ? (
        <div className="card p-4 text-xs text-muted">
          <p className="mb-2 font-medium text-fg">Query language</p>
          <ul className="list-inside list-disc space-y-1">
            <li><code>status:open|done|todo|in_progress</code> or a status name</li>
            <li><code>assignee:me|none|email</code>, <code>author:me</code></li>
            <li><code>priority:low,medium,high,urgent</code></li>
            <li><code>label:bug</code>, <code>sprint:active|none</code>, <code>project:TF</code></li>
            <li><code>due:overdue|today|week|none</code>, <code>created:&gt;-7d</code></li>
            <li>Negate any filter with a leading minus: <code>-status:done</code></li>
            <li>Free text searches titles, descriptions and comments.</li>
          </ul>
        </div>
      ) : null}
    </div>
  );
}
