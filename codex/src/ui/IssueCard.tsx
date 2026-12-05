import React from 'react';
import type { LinearIssueSummary } from '../shared.js';
import { formatShortDate, getInitials } from './api.js';
import {
  PriorityIcon,
  StateIcon,
  SubIssueRingIcon,
  UnassignedIcon,
} from './icons.js';

interface IssueCardProps {
  issue: LinearIssueSummary;
  isSelected: boolean;
  isDragging: boolean;
  onSelect: (issue: LinearIssueSummary) => void;
  onDragStart?: (e: React.DragEvent, issueId: string) => void;
  onDragEnd?: () => void;
}

export const IssueCard = React.memo(function IssueCard({
  issue,
  isSelected,
  isDragging,
  onSelect,
  onDragStart,
  onDragEnd,
}: IssueCardProps) {
  return (
    <article
      className={`issue-card ${isSelected ? 'is-selected' : ''} ${
        isDragging ? 'is-dragging' : ''
      }`}
      draggable={Boolean(onDragStart)}
      onDragStart={onDragStart && ((e) => onDragStart(e, issue.id))}
      onDragEnd={onDragEnd}
      onClick={() => onSelect(issue)}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(issue);
        }
      }}
    >
      <div className="card-header">
        <span className="issue-key">{issue.identifier}</span>
        {issue.parent && (
          <span
            className="parent-crumb"
            title={`${issue.parent.identifier} › ${issue.parent.title}`}
          >
            › {issue.parent.title}
          </span>
        )}
        <div className="card-top-right">
          {issue.assignee ? (
            <span
              className="avatar-circle"
              title={issue.assignee.displayName || issue.assignee.name}
            >
              {getInitials(issue.assignee.displayName || issue.assignee.name)}
            </span>
          ) : (
            <UnassignedIcon size={16} />
          )}
        </div>
      </div>

      <div className="card-title-row">
        <span className="card-state-icon">
          <StateIcon type={issue.state.type} color={issue.state.color} size={14} />
        </span>
        <div className="card-title">{issue.title}</div>
      </div>

      {(issue.priority > 0 ||
        issue.labels.length > 0 ||
        issue.subIssueStats ||
        issue.project) && (
        <div className="card-badges">
          {issue.priority > 0 && (
            <span
              className="meta-pill"
              style={{ padding: '0 5px' }}
              title={issue.priorityLabel}
            >
              <PriorityIcon priority={issue.priority} size={12} />
            </span>
          )}

          {issue.labels.slice(0, 2).map((label) => (
            <span key={label.id} className="meta-pill">
              <span className="label-dot" style={{ backgroundColor: label.color }} />
              {label.name}
            </span>
          ))}

          {issue.labels.length > 2 && (
            <span className="meta-pill">+{issue.labels.length - 2}</span>
          )}

          {issue.subIssueStats && (
            <span
              className="meta-pill"
              title={`${issue.subIssueStats.completed} of ${issue.subIssueStats.total} sub-issues done`}
            >
              <SubIssueRingIcon
                completed={issue.subIssueStats.completed}
                total={issue.subIssueStats.total}
                size={12}
              />
              {issue.subIssueStats.completed}/{issue.subIssueStats.total}
            </span>
          )}

          {issue.project &&
            issue.labels.length === 0 &&
            !issue.subIssueStats && (
              <span className="meta-pill">{issue.project.name}</span>
            )}
        </div>
      )}

      <div className="card-footer">
        <span>
          {issue.dueDate
            ? `Due ${formatShortDate(issue.dueDate)}`
            : `Created ${formatShortDate(issue.createdAt)}`}
        </span>
        {issue.cycle && (
          <span>{issue.cycle.name || `C${issue.cycle.number}`}</span>
        )}
      </div>
    </article>
  );
});

interface IssueListRowProps {
  issue: LinearIssueSummary;
  onSelect: (issue: LinearIssueSummary) => void;
}

export const IssueListRow = React.memo(function IssueListRow({
  issue,
  onSelect,
}: IssueListRowProps) {
  return (
    <div className="list-row" onClick={() => onSelect(issue)}>
      <PriorityIcon priority={issue.priority} />
      <span className="issue-key">{issue.identifier}</span>
      <span className="list-row-title">{issue.title}</span>
      {issue.subIssueStats && (
        <span className="meta-pill">
          <SubIssueRingIcon
            completed={issue.subIssueStats.completed}
            total={issue.subIssueStats.total}
            size={11}
          />
          {issue.subIssueStats.completed}/{issue.subIssueStats.total}
        </span>
      )}
      {issue.assignee ? (
        <span
          className="avatar-circle"
          title={issue.assignee.displayName || issue.assignee.name}
        >
          {getInitials(issue.assignee.displayName || issue.assignee.name)}
        </span>
      ) : (
        <UnassignedIcon size={16} />
      )}
    </div>
  );
});
