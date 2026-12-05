import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import type { BoardPayload, LinearIssueSummary } from '../shared.js';
import { PRIORITY_META } from '../shared.js';
import { callStructuredTool } from './api.js';

interface CreateIssueModalProps {
  app: App;
  board: BoardPayload;
  initialStateId?: string;
  onClose: () => void;
  onCreated: (issue: LinearIssueSummary) => void;
  onError: (msg: string) => void;
}

export function CreateIssueModal({
  app,
  board,
  initialStateId,
  onClose,
  onCreated,
  onError,
}: CreateIssueModalProps) {
  const defaultState =
    initialStateId ||
    board.states.find((s) => s.type === 'unstarted')?.id ||
    board.states[0]?.id ||
    '';

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [stateId, setStateId] = useState(defaultState);
  const [priority, setPriority] = useState(0);
  const [assigneeId, setAssigneeId] = useState(
    board.appliedFilters.assigneeId || '',
  );
  const [projectId, setProjectId] = useState(
    board.appliedFilters.projectId || '',
  );
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !board.activeTeamId || submitting) return;

    setSubmitting(true);
    try {
      const { issue } = await callStructuredTool<{ issue: LinearIssueSummary }>(
        app,
        'issue_create',
        {
          teamId: board.activeTeamId,
          title: title.trim(),
          description: description.trim() || undefined,
          stateId: stateId || undefined,
          priority,
          assigneeId: assigneeId || undefined,
          projectId: projectId || undefined,
        },
      );
      onCreated(issue);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to create issue');
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Create Linear Issue"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form className="modal-card" onSubmit={handleSubmit}>
        <div className="modal-header">
          <strong>New Issue</strong>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          <label className="prop-field">
            <span className="prop-label">Title</span>
            <input
              type="text"
              className="control-input"
              style={{ height: 32 }}
              autoFocus
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Issue title…"
            />
          </label>

          <label className="prop-field">
            <span className="prop-label">Description</span>
            <textarea
              className="drawer-desc"
              style={{ minHeight: 92 }}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional context, acceptance criteria, or links…"
            />
          </label>

          <div className="props-grid">
            <label className="prop-field">
              <span className="prop-label">Status</span>
              <select
                className="control-select"
                value={stateId}
                onChange={(e) => setStateId(e.target.value)}
              >
                {board.states.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="prop-field">
              <span className="prop-label">Priority</span>
              <select
                className="control-select"
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value))}
              >
                {[0, 1, 2, 3, 4].map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_META[p].label}
                  </option>
                ))}
              </select>
            </label>

            <label className="prop-field">
              <span className="prop-label">Assignee</span>
              <select
                className="control-select"
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
              >
                <option value="">Unassigned</option>
                {board.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName || m.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="prop-field">
              <span className="prop-label">Project</span>
              <select
                className="control-select"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
              >
                <option value="">No project</option>
                {board.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!title.trim() || submitting}
          >
            {submitting ? 'Creating…' : 'Create Issue'}
          </button>
        </div>
      </form>
    </div>
  );
}
