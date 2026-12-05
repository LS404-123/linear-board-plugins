import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Folder,
  Link2,
  MessageSquare,
  MessageSquarePlus,
  Pencil,
  Plus,
  Repeat,
  Send,
  X,
} from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import type {
  BoardPayload,
  LinearComment,
  LinearIssueDetail,
  LinearIssueSummary,
} from '../shared.js';
import { PRIORITY_META } from '../shared.js';
import {
  callStructuredTool,
  formatShortDate,
  getInitials,
  isAbortError,
} from './api.js';
import { Markdown } from './Markdown.js';
import {
  PriorityIcon,
  StateIcon,
  SubIssueRingIcon,
  UnassignedIcon,
} from './icons.js';

interface PickerOption {
  value: string;
  label: string;
  icon: React.ReactNode;
}

interface PropertyPickerProps {
  id: string;
  label: string;
  value: string;
  displayLabel: string;
  isPlaceholder?: boolean;
  icon: React.ReactNode;
  options: PickerOption[];
  isOpen: boolean;
  onToggle: (id: string | null) => void;
  onSelect: (value: string) => void;
}

function PropertyPicker({
  id,
  label,
  value,
  displayLabel,
  isPlaceholder = false,
  icon,
  options,
  isOpen,
  onToggle,
  onSelect,
}: PropertyPickerProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 210,
  });

  function handleOpen() {
    if (isOpen) {
      onToggle(null);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const width = Math.max(rect.width + 24, 212);
      const maxTop = window.innerHeight - Math.min(264, options.length * 32 + 16);
      const top = Math.min(rect.bottom + 5, Math.max(12, maxTop));
      const left = Math.min(rect.left, window.innerWidth - width - 12);
      setMenuPos({ top, left: Math.max(12, left), width });
    }
    onToggle(id);
  }

  return (
    <div className="picker-wrap">
      <button
        ref={triggerRef}
        type="button"
        className={`rail-prop-btn ${isOpen ? 'is-open' : ''} ${
          isPlaceholder ? 'is-placeholder' : ''
        }`}
        onClick={handleOpen}
        aria-label={label}
        aria-expanded={isOpen}
      >
        <span className="rail-prop-icon">{icon}</span>
        <span className="rail-prop-text">{displayLabel}</span>
        <ChevronDown size={12} className="rail-prop-caret" />
      </button>

      {isOpen && (
        <div
          className="picker-menu"
          role="listbox"
          aria-label={label}
          style={{ top: menuPos.top, left: menuPos.left, width: menuPos.width }}
        >
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={active}
                className={`picker-option ${active ? 'is-active' : ''}`}
                onClick={() => {
                  onToggle(null);
                  if (opt.value !== value) onSelect(opt.value);
                }}
              >
                <span className="rail-prop-icon">{opt.icon}</span>
                <span className="picker-option-label">{opt.label}</span>
                {active && <Check size={12} className="picker-check" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface IssueDrawerProps {
  app: App;
  issueSummary: LinearIssueSummary;
  cachedDetail?: LinearIssueDetail;
  board: BoardPayload;
  canGoBack?: boolean;
  onGoBack?: () => void;
  onClose: () => void;
  onIssueUpdated: (updated: LinearIssueSummary) => void;
  onDetailLoaded: (detail: LinearIssueDetail) => void;
  onSelectIssueId: (issueId: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function IssueDrawer({
  app,
  issueSummary,
  cachedDetail,
  board,
  canGoBack = false,
  onGoBack,
  onClose,
  onIssueUpdated,
  onDetailLoaded,
  onSelectIssueId,
  onNotify,
}: IssueDrawerProps) {
  const [detail, setDetail] = useState<LinearIssueDetail | null>(cachedDetail ?? null);
  const [loading, setLoading] = useState(!cachedDetail);
  const [saving, setSaving] = useState(false);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(cachedDetail?.title ?? issueSummary.title);
  const [editingDesc, setEditingDesc] = useState(false);
  const [descDraft, setDescDraft] = useState(cachedDetail?.description ?? '');

  const [openPicker, setOpenPicker] = useState<string | null>(null);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [subIssuesOpen, setSubIssuesOpen] = useState(true);
  const [commentText, setCommentText] = useState('');
  const [postingComment, setPostingComment] = useState(false);
  const [openingChat, setOpeningChat] = useState(false);
  const [confirmChatIssueId, setConfirmChatIssueId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'id' | 'url' | null>(null);

  const subIssuesRef = useRef<HTMLElement | null>(null);
  const activityRef = useRef<HTMLElement | null>(null);

  const caps = app.getHostCapabilities();
  const canOpenLinks = caps?.openLinks !== undefined;
  const canOpenNewChat = Boolean(caps?.message && issueSummary.identifier !== '…');

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setDetail(cachedDetail ?? null);
    setLoading(!cachedDetail);
    setEditingTitle(false);
    setEditingDesc(false);
    setConfirmChatIssueId(null);
    setOpenPicker(null);
    setLabelsOpen(false);
    setTitleDraft(cachedDetail?.title ?? issueSummary.title);
    setDescDraft(cachedDetail?.description ?? '');

    callStructuredTool<{ issue: LinearIssueDetail }>(
      app,
      'issue_detail',
      { issueId: issueSummary.id },
      controller.signal,
    )
      .then(({ issue }) => {
        if (!active) return;
        setDetail(issue);
        setTitleDraft(issue.title);
        setDescDraft(issue.description ?? '');
        onDetailLoaded(issue);
      })
      .catch((err) => {
        if (!active || isAbortError(err)) return;
        onNotify(err instanceof Error ? err.message : 'Failed to load issue details', 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [app, cachedDetail, issueSummary.id, issueSummary.title, onDetailLoaded, onNotify]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!openPicker) return;
      const target = e.target as HTMLElement | null;
      if (!target?.closest('.picker-wrap')) {
        setOpenPicker(null);
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (openPicker) {
        setOpenPicker(null);
        return;
      }
      if (editingTitle) {
        setTitleDraft((detail ?? issueSummary).title);
        setEditingTitle(false);
        return;
      }
      if (editingDesc) {
        setDescDraft(detail?.description ?? '');
        setEditingDesc(false);
        return;
      }
      if (labelsOpen) {
        setLabelsOpen(false);
        return;
      }
      onClose();
    };

    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [detail, editingDesc, editingTitle, issueSummary, labelsOpen, onClose, openPicker]);

  const current = detail ?? issueSummary;
  const activeTeam =
    detail?.team ?? board.teams.find((t) => t.id === board.activeTeamId);

  async function patchIssue(patch: Record<string, unknown>) {
    setSaving(true);
    try {
      const { issue } = await callStructuredTool<{ issue: LinearIssueSummary }>(
        app,
        'issue_update',
        { issueId: current.id, ...patch },
      );
      onIssueUpdated(issue);
      setDetail((prev) => (prev ? { ...prev, ...issue } : prev));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function saveTitle() {
    const trimmed = titleDraft.trim();
    setEditingTitle(false);
    if (!trimmed || trimmed === current.title) {
      setTitleDraft(current.title);
      return;
    }
    await patchIssue({ title: trimmed });
    onNotify(`Updated ${current.identifier}`, 'success');
  }

  async function saveDescription() {
    setEditingDesc(false);
    if (!detail || descDraft === (detail.description ?? '')) return;
    await patchIssue({ description: descDraft });
    setDetail((prev) => {
      if (!prev) return prev;
      const next = { ...prev, description: descDraft };
      onDetailLoaded(next);
      return next;
    });
    onNotify('Saved description', 'success');
  }

  async function handleToggleLabel(labelId: string) {
    const existing = current.labels.map((l) => l.id);
    const next = existing.includes(labelId)
      ? existing.filter((id) => id !== labelId)
      : [...existing, labelId];
    await patchIssue({ labelIds: next });
  }

  async function handlePostComment() {
    const body = commentText.trim();
    if (!body || postingComment) return;
    setPostingComment(true);
    try {
      const { comment } = await callStructuredTool<{ comment: LinearComment }>(
        app,
        'comment_create',
        { issueId: current.id, body },
      );
      setDetail((prev) => {
        if (!prev) return prev;
        const updatedDetail = { ...prev, comments: [...prev.comments, comment] };
        onDetailLoaded(updatedDetail);
        return updatedDetail;
      });
      setCommentText('');
      onNotify('Comment posted', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post comment', 'error');
    } finally {
      setPostingComment(false);
    }
  }

  async function copyText(kind: 'id' | 'url', value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(kind);
      setTimeout(() => setCopiedKey(null), 1400);
    } catch {
      onNotify(value, 'info');
    }
  }

  async function openIssueChat() {
    if (!canOpenNewChat || openingChat || confirmChatIssueId !== issueSummary.id) return;
    const reviewedDetail = detail?.id === issueSummary.id ? detail : null;
    const issue = reviewedDetail ?? issueSummary;
    const draft = [
      'Review this Linear issue and suggest the next step.',
      '',
      `${issue.identifier} — ${issue.title}`,
      `Status: ${issue.state.name}`,
      issue.url,
    ];
    const description = reviewedDetail?.description?.trim();
    if (description) {
      draft.push('', 'Issue description:', description.replace(/^/gm, '> '));
    }

    setOpeningChat(true);
    try {
      const message: Parameters<App['sendMessage']>[0] & {
        _meta: { 'com.google.antigravity/message': { target: 'new' } };
      } = {
        role: 'user',
        content: [{ type: 'text', text: draft.join('\n') }],
        _meta: { 'com.google.antigravity/message': { target: 'new' } },
      };
      const result = await app.sendMessage(message);
      if (result.isError) throw new Error('The new chat did not open.');
      setConfirmChatIssueId(null);
      onNotify(`Started a new Antigravity chat for ${issue.identifier}`, 'success');
    } catch {
      onNotify('Could not start a new Antigravity chat. Try again.', 'error');
    } finally {
      setOpeningChat(false);
    }
  }

  const handleOpenExternal = canOpenLinks
    ? (url: string) => {
        void app.openLink({ url });
      }
    : undefined;

  const subCompleted =
    detail?.children.filter(
      (c) => c.state.type === 'completed' || c.state.type === 'canceled',
    ).length ?? 0;
  const subTotal = detail?.children.length ?? 0;
  const subPct = subTotal > 0 ? Math.round((subCompleted / subTotal) * 100) : 0;
  const commentCount = detail?.comments.length ?? 0;

  const viewerName = board.viewer?.displayName || board.viewer?.name || 'Me';

  return (
    <div
      className="issue-box-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Issue ${current.identifier}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="issue-box"
        style={
          {
            '--issue-state-color': current.state.color || '#5e6ad2',
          } as React.CSSProperties
        }
      >
        <div className="issue-box-accent-bar" aria-hidden="true" />

        <header className="issue-box-header">
          <div className="issue-box-crumb">
            {canGoBack && onGoBack && (
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                style={{ width: 24, height: 24 }}
                onClick={onGoBack}
                title="Back to previous issue"
                aria-label="Back to previous issue"
              >
                <ArrowLeft size={13} />
              </button>
            )}
            {activeTeam && (
              <>
                <span className="crumb-team">{activeTeam.name}</span>
                <span className="crumb-sep">/</span>
              </>
            )}
            {current.parent && (
              <>
                <button
                  type="button"
                  className="crumb-link"
                  onClick={() => onSelectIssueId(current.parent!.id)}
                  title={current.parent.title}
                >
                  {current.parent.identifier}
                </button>
                <span className="crumb-sep">/</span>
              </>
            )}
            <button
              type="button"
              className="crumb-id-pill"
              onClick={() => copyText('id', current.identifier)}
              title="Copy issue ID"
            >
              <span className="issue-key">{current.identifier}</span>
              {copiedKey === 'id' ? <Check size={11} /> : <Copy size={11} />}
            </button>
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              style={{ width: 24, height: 24 }}
              onClick={() => copyText('url', current.url)}
              title="Copy Linear link"
              aria-label="Copy Linear link"
            >
              {copiedKey === 'url' ? <Check size={12} /> : <Link2 size={12} />}
            </button>
            {saving && <span className="saving-pill">Saving…</span>}
          </div>

          <div className="issue-box-header-actions">
            {canOpenLinks && (
              <button
                type="button"
                className="btn btn-subtle-pill"
                onClick={() => app.openLink({ url: current.url })}
                title="Open in Linear"
              >
                <ExternalLink size={12} />
                Linear
              </button>
            )}
            <button
              type="button"
              className="btn-close-box"
              onClick={onClose}
              aria-label="Close issue box"
              title="Close (Esc)"
            >
              <kbd className="kbd-hint">ESC</kbd>
              <X size={14} />
            </button>
          </div>
        </header>

        <div className="issue-box-body">
          {/* Left Reading Canvas */}
          <div className="issue-box-main">
            <div className="issue-box-main-inner">
              <div className="mission-hero">
                {editingTitle ? (
                  <textarea
                    className="issue-title-editor"
                    rows={2}
                    autoFocus
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={saveTitle}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void saveTitle();
                      }
                    }}
                  />
                ) : (
                  <h2
                    className="issue-title-heading"
                    onClick={() => setEditingTitle(true)}
                    title="Click to edit title"
                  >
                    {current.title}
                  </h2>
                )}

                <div className="mission-signal-strip">
                  <span className="signal-state-pill">
                    <StateIcon
                      type={current.state.type}
                      color={current.state.color}
                      size={13}
                    />
                    {current.state.name}
                  </span>

                  {current.priority > 0 && (
                    <span className="signal-pill">
                      <PriorityIcon priority={current.priority} size={12} />
                      {PRIORITY_META[current.priority].shortLabel}
                    </span>
                  )}

                  {current.project && (
                    <span className="signal-pill">
                      <Folder
                        size={11}
                        color={current.project.color || 'var(--text-tertiary)'}
                      />
                      {current.project.name}
                    </span>
                  )}

                  <div className="signal-jumps">
                    {subTotal > 0 && (
                      <button
                        type="button"
                        className="jump-chip"
                        onClick={() =>
                          subIssuesRef.current?.scrollIntoView({ behavior: 'smooth' })
                        }
                      >
                        <SubIssueRingIcon
                          completed={subCompleted}
                          total={subTotal}
                          size={11}
                        />
                        {subCompleted}/{subTotal}
                      </button>
                    )}
                    {commentCount > 0 && (
                      <button
                        type="button"
                        className="jump-chip"
                        onClick={() =>
                          activityRef.current?.scrollIntoView({ behavior: 'smooth' })
                        }
                      >
                        <MessageSquare size={11} />
                        {commentCount}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <section className="issue-desc-block">
                {loading && !detail ? (
                  <div className="issue-desc-skeleton">
                    <div className="skeleton-line" style={{ width: '92%' }} />
                    <div className="skeleton-line" style={{ width: '78%' }} />
                    <div className="skeleton-line" style={{ width: '85%' }} />
                    <div className="skeleton-line" style={{ width: '52%' }} />
                  </div>
                ) : editingDesc ? (
                  <div className="desc-editor-wrap">
                    <textarea
                      className="drawer-desc"
                      style={{ minHeight: 220 }}
                      autoFocus
                      value={descDraft}
                      onChange={(e) => setDescDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                          e.preventDefault();
                          void saveDescription();
                        }
                      }}
                      placeholder="Write description in Markdown…"
                    />
                    <div className="desc-editor-actions">
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          setDescDraft(detail?.description ?? '');
                          setEditingDesc(false);
                        }}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={saveDescription}
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : detail?.description?.trim() ? (
                  <div className="issue-desc-surface">
                    <button
                      type="button"
                      className="btn btn-subtle-pill btn-xs desc-edit-float"
                      onClick={() => setEditingDesc(true)}
                      title="Edit description"
                    >
                      <Pencil size={11} />
                      Edit
                    </button>
                    <div className="issue-desc-read">
                      <Markdown
                        text={detail.description}
                        onOpenLink={handleOpenExternal}
                      />
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="empty-desc-btn"
                    onClick={() => setEditingDesc(true)}
                  >
                    Add description…
                  </button>
                )}
              </section>

              {detail && subTotal > 0 && (
                <section ref={subIssuesRef} className="mission-table-card">
                  <div className="mission-table-header">
                    <button
                      type="button"
                      className="issue-section-toggle"
                      onClick={() => setSubIssuesOpen((v) => !v)}
                    >
                      {subIssuesOpen ? (
                        <ChevronDown size={13} />
                      ) : (
                        <ChevronRight size={13} />
                      )}
                      <span className="issue-section-label">Sub-issues</span>
                      <span className="mission-count-pill">
                        {subCompleted}/{subTotal}
                      </span>
                    </button>
                    <div className="sub-progress-wrap">
                      <span className="sub-progress-pct">{subPct}%</span>
                      <div className="sub-progress-bar" aria-hidden="true">
                        <div
                          className="sub-progress-fill"
                          style={{ width: `${subPct}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {subIssuesOpen && (
                    <div className="mission-table-rows">
                      {detail.children.map((child) => (
                        <button
                          key={child.id}
                          type="button"
                          className="mission-row"
                          onClick={() => onSelectIssueId(child.id)}
                        >
                          <span className="mission-row-icon">
                            <StateIcon
                              type={child.state.type}
                              color={child.state.color}
                              size={13}
                            />
                          </span>
                          <span className="mission-row-id">{child.identifier}</span>
                          <span className="mission-row-title">{child.title}</span>
                          <span className="mission-row-meta">
                            {child.priority > 0 && (
                              <PriorityIcon priority={child.priority} size={12} />
                            )}
                            <span className="mission-state-tag">
                              {child.state.name}
                            </span>
                            <ChevronRight size={13} className="subissue-arrow" />
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}

              <section ref={activityRef} className="issue-divider-section">
                <div className="issue-section-head">
                  <span className="issue-section-label">
                    Activity {detail ? `· ${commentCount}` : ''}
                  </span>
                </div>

                {detail && commentCount > 0 && (
                  <div className="timeline-list">
                    {detail.comments.map((comment) => {
                      const authorName =
                        comment.user?.displayName || comment.user?.name || 'User';
                      return (
                        <div key={comment.id} className="timeline-item">
                          <div className="timeline-avatar-col">
                            <span className="avatar-circle timeline-avatar">
                              {getInitials(authorName)}
                            </span>
                            <span className="timeline-rail" aria-hidden="true" />
                          </div>
                          <div className="timeline-card">
                            <div className="timeline-card-head">
                              <strong className="timeline-author">{authorName}</strong>
                              <span className="timeline-date">
                                {formatShortDate(comment.createdAt)}
                              </span>
                            </div>
                            <div className="timeline-card-body">
                              <Markdown
                                text={comment.body}
                                onOpenLink={handleOpenExternal}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="composer-card">
                  <div className="composer-top">
                    <span className="avatar-circle" style={{ marginTop: 4 }}>
                      {getInitials(viewerName)}
                    </span>
                    <textarea
                      className="composer-textarea"
                      rows={2}
                      value={commentText}
                      onChange={(e) => setCommentText(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                          e.preventDefault();
                          void handlePostComment();
                        }
                      }}
                      placeholder="Write a comment…"
                    />
                  </div>
                  <div className="composer-footer">
                    <span className="composer-hint">
                      Markdown supported · <kbd className="kbd-hint">⌘↵</kbd> to send
                    </span>
                    <button
                      type="button"
                      className="btn btn-primary btn-xs"
                      style={{ height: 26, padding: '0 11px' }}
                      disabled={!commentText.trim() || postingComment}
                      onClick={handlePostComment}
                    >
                      <Send size={11} />
                      {postingComment ? 'Posting…' : 'Comment'}
                    </button>
                  </div>
                </div>
              </section>
            </div>
          </div>

          {/* Right Machined Properties Rail */}
          <aside className="issue-box-rail">
            <div className="rail-section">
              {canOpenNewChat && (
                confirmChatIssueId === issueSummary.id ? (
                  <div className="issue-chat-confirm" role="group" aria-label="Start a new Antigravity chat">
                    <span>Send {issueSummary.identifier} to a new chat?</span>
                    <div className="toolbar-row">
                      <button type="button" className="btn btn-primary" onClick={openIssueChat} disabled={openingChat}>
                        {openingChat ? 'Starting…' : 'Start chat'}
                      </button>
                      <button type="button" className="btn" disabled={openingChat}
                        onClick={() => setConfirmChatIssueId(null)}>Cancel</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" className="btn" onClick={() => setConfirmChatIssueId(issueSummary.id)}>
                    <MessageSquarePlus size={13} aria-hidden="true" />New Antigravity chat
                  </button>
                )
              )}
              <span className="rail-heading">Properties</span>
              <div className="rail-kv-grid">
                <span className="rail-kv-key">Status</span>
                <PropertyPicker
                  id="status"
                  label="Status"
                  value={current.state.id}
                  displayLabel={current.state.name}
                  icon={
                    <StateIcon
                      type={current.state.type}
                      color={current.state.color}
                      size={14}
                    />
                  }
                  options={board.states.map((s) => ({
                    value: s.id,
                    label: s.name,
                    icon: <StateIcon type={s.type} color={s.color} size={14} />,
                  }))}
                  isOpen={openPicker === 'status'}
                  onToggle={setOpenPicker}
                  onSelect={(stateId) => patchIssue({ stateId })}
                />

                <span className="rail-kv-key">Priority</span>
                <PropertyPicker
                  id="priority"
                  label="Priority"
                  value={String(current.priority)}
                  displayLabel={
                    current.priority === 0
                      ? 'None'
                      : PRIORITY_META[current.priority].label
                  }
                  isPlaceholder={current.priority === 0}
                  icon={<PriorityIcon priority={current.priority} size={13} />}
                  options={[0, 1, 2, 3, 4].map((p) => ({
                    value: String(p),
                    label: PRIORITY_META[p].label,
                    icon: <PriorityIcon priority={p} size={13} />,
                  }))}
                  isOpen={openPicker === 'priority'}
                  onToggle={setOpenPicker}
                  onSelect={(p) => patchIssue({ priority: Number(p) })}
                />

                <span className="rail-kv-key">Assignee</span>
                <PropertyPicker
                  id="assignee"
                  label="Assignee"
                  value={current.assignee?.id ?? ''}
                  displayLabel={
                    current.assignee
                      ? current.assignee.displayName || current.assignee.name
                      : 'Unassigned'
                  }
                  isPlaceholder={!current.assignee}
                  icon={
                    current.assignee ? (
                      <span
                        className="avatar-circle"
                        style={{ width: 16, height: 16, fontSize: 9 }}
                      >
                        {getInitials(
                          current.assignee.displayName || current.assignee.name,
                        )}
                      </span>
                    ) : (
                      <UnassignedIcon size={15} />
                    )
                  }
                  options={[
                    {
                      value: '',
                      label: 'Unassigned',
                      icon: <UnassignedIcon size={15} />,
                    },
                    ...board.members.map((m) => {
                      const name = m.displayName || m.name;
                      return {
                        value: m.id,
                        label: name,
                        icon: (
                          <span
                            className="avatar-circle"
                            style={{ width: 16, height: 16, fontSize: 9 }}
                          >
                            {getInitials(name)}
                          </span>
                        ),
                      };
                    }),
                  ]}
                  isOpen={openPicker === 'assignee'}
                  onToggle={setOpenPicker}
                  onSelect={(val) => patchIssue({ assigneeId: val || null })}
                />

                <span className="rail-kv-key">Project</span>
                <PropertyPicker
                  id="project"
                  label="Project"
                  value={current.project?.id ?? ''}
                  displayLabel={current.project?.name || 'None'}
                  isPlaceholder={!current.project}
                  icon={
                    <Folder
                      size={13}
                      color={current.project?.color || 'var(--text-tertiary)'}
                    />
                  }
                  options={[
                    {
                      value: '',
                      label: 'No project',
                      icon: <Folder size={13} color="var(--text-tertiary)" />,
                    },
                    ...board.projects.map((p) => ({
                      value: p.id,
                      label: p.name,
                      icon: <Folder size={13} color={p.color || 'var(--accent)'} />,
                    })),
                  ]}
                  isOpen={openPicker === 'project'}
                  onToggle={setOpenPicker}
                  onSelect={(val) => patchIssue({ projectId: val || null })}
                />

                {board.cycles.length > 0 && (
                  <>
                    <span className="rail-kv-key">Cycle</span>
                    <PropertyPicker
                      id="cycle"
                      label="Cycle"
                      value={current.cycle?.id ?? ''}
                      displayLabel={
                        current.cycle
                          ? current.cycle.name || `Cycle ${current.cycle.number}`
                          : 'None'
                      }
                      isPlaceholder={!current.cycle}
                      icon={<Repeat size={13} color="var(--text-tertiary)" />}
                      options={[
                        {
                          value: '',
                          label: 'No cycle',
                          icon: <Repeat size={13} color="var(--text-tertiary)" />,
                        },
                        ...board.cycles.map((c) => ({
                          value: c.id,
                          label: c.name
                            ? `Cycle ${c.number}: ${c.name}`
                            : `Cycle ${c.number}`,
                          icon: <Repeat size={13} color="var(--accent)" />,
                        })),
                      ]}
                      isOpen={openPicker === 'cycle'}
                      onToggle={setOpenPicker}
                      onSelect={(val) => patchIssue({ cycleId: val || null })}
                    />
                  </>
                )}
              </div>
            </div>

            {board.labels.length > 0 && (
              <div className="rail-section">
                <div className="rail-head-inline">
                  <span className="rail-heading">Labels</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => setLabelsOpen((v) => !v)}
                  >
                    <Plus size={11} />
                    {labelsOpen ? 'Done' : 'Edit'}
                  </button>
                </div>

                {current.labels.length > 0 && !labelsOpen && (
                  <div className="labels-picker">
                    {current.labels.map((label) => (
                      <span key={label.id} className="meta-pill">
                        <span
                          className="label-dot"
                          style={{ backgroundColor: label.color }}
                        />
                        {label.name}
                      </span>
                    ))}
                  </div>
                )}

                {current.labels.length === 0 && !labelsOpen && (
                  <button
                    type="button"
                    className="rail-muted-btn"
                    onClick={() => setLabelsOpen(true)}
                  >
                    + Add label
                  </button>
                )}

                {labelsOpen && (
                  <div className="labels-picker">
                    {board.labels.map((label) => {
                      const selected = current.labels.some((l) => l.id === label.id);
                      return (
                        <button
                          key={label.id}
                          type="button"
                          className={`label-toggle ${selected ? 'is-selected' : ''}`}
                          onClick={() => handleToggleLabel(label.id)}
                        >
                          <span
                            className="label-dot"
                            style={{ backgroundColor: label.color }}
                          />
                          {label.name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="rail-meta-footer">
              <div className="rail-meta-row">
                <span>Created</span>
                <strong>{formatShortDate(current.createdAt)}</strong>
              </div>
              <div className="rail-meta-row">
                <span>Updated</span>
                <strong>{formatShortDate(current.updatedAt)}</strong>
              </div>
              {detail?.estimate != null && (
                <div className="rail-meta-row">
                  <span>Estimate</span>
                  <strong>{detail.estimate} pt</strong>
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
