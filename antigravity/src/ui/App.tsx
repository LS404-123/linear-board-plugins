import React, { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  ChevronLeft,
  ChevronRight,
  Columns3,
  ExternalLink,
  Funnel,
  KeyRound,
  List,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useApp, useHostStyles } from '@modelcontextprotocol/ext-apps/react';
import { fetchBoardPages, startBoardAutoRefresh } from '../../../shared/boardRefresh.js';
import type {
  BoardFilters,
  BoardPayload,
  LinearIssueDetail,
  LinearIssueSummary,
  LinearState,
  UpdateApplyResult,
  UpdateStatus,
} from '../shared.js';
import { BOARD_VERSION, PRIORITY_META } from '../shared.js';
import {
  callStructuredTool,
  isAbortError,
} from './api.js';
import { CreateIssueModal } from './CreateIssueModal.js';
import { IssueCard, IssueListRow } from './IssueCard.js';
import { PriorityIcon, StateIcon } from './icons.js';
import { IssueDrawer } from './IssueDrawer.js';

type ViewMode = 'board' | 'list';
type SortMode = 'updated' | 'priority' | 'created' | 'due';
type GroupMode = 'status' | 'priority' | 'assignee' | 'none';

interface IssueGroup {
  id: string;
  name: string;
  state?: LinearState;
  priority?: number;
  issues: LinearIssueSummary[];
}

const MAX_DETAIL_CACHE = 40;
const PRIORITIES = [1, 2, 3, 4, 0];

export function App() {
  const [board, setBoard] = useState<BoardPayload | null>(null);
  const [showKeySettings, setShowKeySettings] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('board');
  const [sortMode, setSortMode] = useState<SortMode>('updated');
  const [groupMode, setGroupMode] = useState<GroupMode>('status');
  const [reverseOrder, setReverseOrder] = useState(false);
  const [hideEmptyCols, setHideEmptyCols] = useState(false);
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [openPanel, setOpenPanel] = useState<'display' | 'filters' | 'update' | null>(null);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const [searchDraft, setSearchDraft] = useState('');
  const [selectedIssue, setSelectedIssue] = useState<LinearIssueSummary | null>(null);
  const [issueHistory, setIssueHistory] = useState<LinearIssueSummary[]>([]);
  const [createForStateId, setCreateForStateId] = useState<string | null>(null);
  const [dragIssueId, setDragIssueId] = useState<string | null>(null);
  const [dropStateId, setDropStateId] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    text: string;
    tone: 'info' | 'success' | 'error';
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const displayButtonRef = useRef<HTMLButtonElement | null>(null);
  const filterButtonRef = useRef<HTMLButtonElement | null>(null);
  const updateButtonRef = useRef<HTMLButtonElement | null>(null);
  const updateCheckedOnMountRef = useRef(false);
  const searchTimerRef = useRef<number | null>(null);
  const requestedSearchRef = useRef<Pick<BoardFilters, 'query'> | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const hasToolResultRef = useRef(false);
  const activeFetchRef = useRef<{ controller: AbortController; background: boolean } | null>(null);
  const pendingMovesRef = useRef(0);
  const detailCacheRef = useRef<Map<string, LinearIssueDetail>>(new Map());

  const notify = useCallback(
    (text: string, tone: 'info' | 'success' | 'error' = 'info') => {
      setToast({ text, tone });
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (tone !== 'error') {
        toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
      }
    },
    [],
  );

  const { app, error: connectError } = useApp({
    appInfo: { name: 'Linear Board', version: BOARD_VERSION },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolinput = () => {
        if (activeFetchRef.current?.background) activeFetchRef.current.controller.abort();
        setLoading(true);
      };
      createdApp.ontoolresult = (result) => {
        hasToolResultRef.current = Boolean(result.isError || result.structuredContent);
        if (result.isError) {
          const text = result.content
            ?.map((c) => (c.type === 'text' ? c.text : ''))
            .filter(Boolean)
            .join(' ');
          notify(text || 'Failed to load Linear Board', 'error');
          setLoading(false);
          return;
        }
        const resultData = result.structuredContent;
        if (resultData) {
          const payload = resultData as unknown as BoardPayload;
          setBoard(payload);
          setSearchDraft(payload.appliedFilters?.query ?? '');
        }
        setLoading(false);
      };
      createdApp.ontoolcancelled = () => {
        setLoading(false);
      };
      createdApp.onerror = (err) => {
        notify(err.message, 'error');
      };
    },
  });

  useHostStyles(app, app?.getHostContext());

  const fetchWithFilters = useCallback(
    async (
      nextFilters: BoardFilters & { forceRefresh?: boolean },
      appendAfter?: string,
      refreshIssueCount?: number,
    ) => {
      if (!app) return;
      const background = refreshIssueCount !== undefined;
      if (background && activeFetchRef.current) return;
      activeFetchRef.current?.controller.abort();
      const controller = new AbortController();
      activeFetchRef.current = { controller, background };

      if (!background) {
        if (searchTimerRef.current !== null) window.clearTimeout(searchTimerRef.current);
        requestedSearchRef.current = { query: nextFilters.query };
        setRefreshing(true);
      }
      try {
        const next = await fetchBoardPages(
          (after) => {
            controller.signal.throwIfAborted();
            return callStructuredTool<BoardPayload>(app, 'board_fetch', { ...nextFilters, after }, controller.signal);
          },
          appendAfter,
          refreshIssueCount,
        );
        if (controller.signal.aborted) return;

        setBoard((prev) => {
          if (appendAfter && prev) {
            const seen = new Set(prev.issues.map((i) => i.id));
            const merged = [
              ...prev.issues,
              ...next.issues.filter((i) => !seen.has(i.id)),
            ];
            return { ...next, issues: merged };
          }
          return next;
        });
        if (!background) setToast((prev) => (prev?.tone === 'error' ? null : prev));
      } catch (err) {
        if (background || controller.signal.aborted || isAbortError(err)) return;
        notify(err instanceof Error ? err.message : 'Refresh failed', 'error');
      } finally {
        if (activeFetchRef.current?.controller === controller) {
          activeFetchRef.current = null;
          if (!background) {
            setRefreshing(false);
            setLoading(false);
          }
        }
      }
    },
    [app, notify],
  );

  useEffect(() => {
    if (!app) return;
    const timer = window.setTimeout(() => {
      if (!hasToolResultRef.current) {
        void fetchWithFilters({});
      }
    }, 800);
    return () => {
      window.clearTimeout(timer);
      activeFetchRef.current?.controller.abort();
    };
  }, [app, fetchWithFilters]);

  const checkForUpdates = useCallback(
    async (force = false, silent = false) => {
      if (!app) return;
      setCheckingUpdate(true);
      try {
        const status = await callStructuredTool<UpdateStatus>(app, 'update_check', { force });
        setUpdateStatus(status);
        if (!silent && !status.hasUpdate && !status.error) {
          notify(`Linear Board v${status.currentVersion} is up to date`, 'info');
        }
      } catch (err) {
        if (!silent) {
          notify(err instanceof Error ? err.message : 'Update check failed', 'error');
        }
      } finally {
        setCheckingUpdate(false);
      }
    },
    [app, notify],
  );

  const handleApplyUpdate = useCallback(async () => {
    if (!app || applyingUpdate) return;
    setApplyingUpdate(true);
    try {
      const result = await callStructuredTool<UpdateApplyResult>(app, 'update_apply', {});
      if (result.status) setUpdateStatus(result.status);
      notify(result.message, result.ok ? 'success' : 'error');
      if (result.ok) setOpenPanel(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update failed', 'error');
    } finally {
      setApplyingUpdate(false);
    }
  }, [app, applyingUpdate, notify]);

  useEffect(() => {
    if (!app || !board || updateCheckedOnMountRef.current) return;
    updateCheckedOnMountRef.current = true;
    const timer = window.setTimeout(() => {
      void checkForUpdates(false, true);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [app, board, checkForUpdates]);

  useEffect(() => {
    const onOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        openPanel &&
        !panelRef.current?.contains(target) &&
        !displayButtonRef.current?.contains(target) &&
        !filterButtonRef.current?.contains(target) &&
        !updateButtonRef.current?.contains(target)
      ) {
        setOpenPanel(null);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openPanel && !selectedIssue && createForStateId === null) {
        setOpenPanel(null);
        const targetRef =
          openPanel === 'display'
            ? displayButtonRef
            : openPanel === 'update'
              ? updateButtonRef
              : filterButtonRef;
        targetRef.current?.focus();
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        panelRef.current?.contains(e.target as Node) ||
        selectedIssue ||
        createForStateId !== null
      ) {
        return;
      }
      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key.toLowerCase() === 'c' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        const defaultCol =
          board?.states.find((s) => s.type === 'unstarted')?.id ??
          board?.states[0]?.id ??
          '';
        setCreateForStateId(defaultCol);
      }
    };

    window.addEventListener('click', onOutsideClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('click', onOutsideClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [board?.states, createForStateId, openPanel, selectedIssue]);

  useEffect(() => {
    if (openPanel) panelRef.current?.focus();
  }, [openPanel]);

  const currentFilters: BoardFilters = board?.appliedFilters ?? {};
  const needsServerSearch = Boolean(board?.hasNextPage || currentFilters.query);
  const canAutoRefresh = Boolean(board && !board.needsAuth && !loading && !connectError &&
    !showKeySettings && !selectedIssue && createForStateId === null && !dragIssueId);
  const autoRefresh = useEffectEvent(() => {
    if (!canAutoRefresh || !board || document.hidden || pendingMovesRef.current > 0) return;
    void fetchWithFilters(currentFilters, undefined, board.issues.length);
  });

  useEffect(() => {
    if (!app || !canAutoRefresh) return;
    const stop = startBoardAutoRefresh(() => autoRefresh());
    return () => {
      stop();
      if (activeFetchRef.current?.background) activeFetchRef.current.controller.abort();
    };
  }, [app, canAutoRefresh]);

  const applyFilterPatch = useCallback(
    (patch: Partial<BoardFilters>) => {
      const merged: BoardFilters = { ...currentFilters, ...patch };
      if (needsServerSearch && !('query' in patch)) {
        merged.query = searchDraft.trim() || undefined;
      }
      if ('teamId' in patch && patch.teamId !== currentFilters.teamId) {
        merged.projectId = undefined;
        merged.cycleId = undefined;
        merged.stateId = undefined;
        merged.assigneeId = undefined;
        merged.labelId = undefined;
      }
      void fetchWithFilters(merged);
    },
    [currentFilters, fetchWithFilters, needsServerSearch, searchDraft],
  );

  useEffect(() => {
    const query = searchDraft.trim() || undefined;
    const requested = requestedSearchRef.current;
    if (refreshing || !needsServerSearch || query === currentFilters.query || (requested && query === requested.query)) return;
    const timer = window.setTimeout(() => applyFilterPatch({ query }), 320);
    searchTimerRef.current = timer;
    return () => window.clearTimeout(timer);
  }, [applyFilterPatch, currentFilters.query, needsServerSearch, refreshing, searchDraft]);

  function handleSearchChange(value: string) {
    requestedSearchRef.current = null;
    setSearchDraft(value);
  }

  const filteredAndSortedIssues = useMemo(() => {
    const rawList = board?.issues ?? [];
    const q = searchDraft.trim().toLowerCase();

    const filtered = q && q !== currentFilters.query?.toLowerCase()
      ? rawList.filter((issue) => {
          if (issue.identifier.toLowerCase().includes(q)) return true;
          if (issue.title.toLowerCase().includes(q)) return true;
          if (issue.parent?.title.toLowerCase().includes(q)) return true;
          if (issue.parent?.identifier.toLowerCase().includes(q)) return true;
          if (issue.labels.some((l) => l.name.toLowerCase().includes(q))) return true;
          if (
            issue.assignee &&
            (issue.assignee.displayName || issue.assignee.name)
              .toLowerCase()
              .includes(q)
          ) {
            return true;
          }
          return false;
        })
      : rawList;

    const direction = reverseOrder ? -1 : 1;
    return [...filtered].sort((a, b) => {
      const recent = b.updatedAt.localeCompare(a.updatedAt);
      if (sortMode === 'priority') {
        return direction * ((a.priority || 5) - (b.priority || 5) || recent);
      }
      if (sortMode === 'created') {
        return direction * (b.createdAt.localeCompare(a.createdAt) || recent);
      }
      if (sortMode === 'due') {
        if (!a.dueDate || !b.dueDate) return Number(!a.dueDate) - Number(!b.dueDate) || recent;
        return direction * (a.dueDate.localeCompare(b.dueDate) || recent);
      }
      return direction * recent;
    });
  }, [board?.issues, currentFilters.query, reverseOrder, searchDraft, sortMode]);

  const visibleStates = useMemo(() => {
    if (!board) return [];
    return board.states.filter((state) =>
      currentFilters.includeCompleted || (state.type !== 'completed' && state.type !== 'canceled'),
    );
  }, [board, currentFilters.includeCompleted]);

  const groups = useMemo(() => {
    const buckets = new Map<string, IssueGroup>();
    if (groupMode === 'status') {
      for (const state of visibleStates) {
        if (currentFilters.stateId && currentFilters.stateId !== state.id) continue;
        buckets.set(state.id, { id: state.id, name: state.name, state, issues: [] });
      }
    } else if (groupMode === 'priority') {
      for (const priority of PRIORITIES) {
        if (currentFilters.priority !== undefined && currentFilters.priority !== priority) continue;
        const id = `priority-${priority}`;
        buckets.set(id, { id, name: PRIORITY_META[priority].label, priority, issues: [] });
      }
    } else if (groupMode === 'none') {
      buckets.set('issues', { id: 'issues', name: 'Issues', issues: [] });
    }
    for (const issue of filteredAndSortedIssues) {
      if (groupMode === 'assignee') {
        const id = issue.assignee?.id ?? 'unassigned';
        if (!buckets.has(id)) {
          const name = issue.assignee?.displayName || issue.assignee?.name || 'Unassigned';
          buckets.set(id, { id, name, issues: [] });
        }
        buckets.get(id)?.issues.push(issue);
      } else {
        const id = groupMode === 'status' ? issue.state.id
          : groupMode === 'priority' ? `priority-${issue.priority}` : 'issues';
        buckets.get(id)?.issues.push(issue);
      }
    }
    const result = Array.from(buckets.values());
    if (groupMode === 'assignee') {
      result.sort((a, b) => Number(a.id === 'unassigned') - Number(b.id === 'unassigned')
        || a.name.localeCompare(b.name));
    }
    return hideEmptyCols ? result.filter((group) => group.issues.length > 0) : result;
  }, [currentFilters.priority, currentFilters.stateId, filteredAndSortedIssues, groupMode, hideEmptyCols, visibleStates]);

  const toggleGroup = useCallback((id: string) => {
    setCollapsedGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const moveIssueToState = useCallback(
    async (issue: LinearIssueSummary, targetState: LinearState) => {
      if (!app || issue.state.id === targetState.id) return;
      const previousState = issue.state;
      if (activeFetchRef.current?.background) activeFetchRef.current.controller.abort();
      pendingMovesRef.current += 1;

      setBoard((prev) =>
        prev
          ? {
              ...prev,
              issues: prev.issues.map((it) =>
                it.id === issue.id ? { ...it, state: targetState } : it,
              ),
            }
          : prev,
      );

      try {
        const { issue: updated } = await callStructuredTool<{
          issue: LinearIssueSummary;
        }>(app, 'issue_update', {
          issueId: issue.id,
          stateId: targetState.id,
        });
        setBoard((prev) =>
          prev
            ? {
                ...prev,
                issues: prev.issues.map((it) => (it.id === updated.id ? updated : it)),
              }
            : prev,
        );
        setSelectedIssue((curr) => (curr?.id === updated.id ? updated : curr));
        notify(`Moved ${updated.identifier} to ${targetState.name}`, 'success');
      } catch (err) {
        setBoard((prev) =>
          prev
            ? {
                ...prev,
                issues: prev.issues.map((it) =>
                  it.id === issue.id ? { ...it, state: previousState } : it,
                ),
              }
            : prev,
        );
        notify(err instanceof Error ? err.message : 'Failed to move issue', 'error');
      } finally {
        pendingMovesRef.current -= 1;
      }
    },
    [app, notify],
  );

  const handleCardDragStart = useCallback(
    (e: React.DragEvent, issueId: string) => {
      setDragIssueId(issueId);
      e.dataTransfer.setData('text/plain', issueId);
      e.dataTransfer.effectAllowed = 'move';
    },
    [],
  );

  const handleCardDragEnd = useCallback(() => {
    setDragIssueId(null);
    setDropStateId(null);
  }, []);

  const handleSelectIssue = useCallback((issue: LinearIssueSummary) => {
    setIssueHistory([]);
    setSelectedIssue(issue);
  }, []);

  const handleDetailLoaded = useCallback((detail: LinearIssueDetail) => {
    const cache = detailCacheRef.current;
    const key = `${detail.id}:${detail.updatedAt}`;
    cache.delete(key);
    cache.set(key, detail);
    if (cache.size > MAX_DETAIL_CACHE) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey) cache.delete(oldestKey);
    }
  }, []);

  const handleIssueUpdated = useCallback((updated: LinearIssueSummary) => {
    setBoard((prev) =>
      prev
        ? {
            ...prev,
            issues: prev.issues.map((it) => (it.id === updated.id ? updated : it)),
          }
        : prev,
    );
    setSelectedIssue((curr) => (curr?.id === updated.id ? updated : curr));
  }, []);

  const handleIssueCreated = useCallback(
    (created: LinearIssueSummary) => {
      setBoard((prev) =>
        prev ? { ...prev, issues: [created, ...prev.issues] } : prev,
      );
      setCreateForStateId(null);
      notify(`Created ${created.identifier}`, 'success');
    },
    [notify],
  );

  if (connectError) {
    return (
      <div className="app-shell center-state">
        <div className="setup-card">
          <h2>Connection error</h2>
          <p>{connectError.message}</p>
        </div>
      </div>
    );
  }

  if (loading && !board) {
    return (
      <div className="app-shell">
        <div className="toolbar">
          <div className="toolbar-row">
            <h1 className="brand-mark board-title">Linear Board</h1>
            <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>
              Loading workspace…
            </span>
          </div>
        </div>
        <div className="skeleton-track">
          {[0, 1, 2, 3].map((col) => (
            <div key={col} className="skeleton-col">
              <div className="skeleton-box" style={{ height: 22 }} />
              <div className="skeleton-box" />
              <div className="skeleton-box" />
              <div className="skeleton-box" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (showKeySettings || board?.needsAuth) {
    return (
      <div className="app-shell center-state">
        <div className="setup-card">
          <h2 className="brand-mark"><KeyRound size={16} aria-hidden="true" />Linear API key</h2>
          {board?.authError && <p>{board.authError}</p>}
          <p>Open Antigravity <strong>Customizations → Installed → Linear Board</strong> and set your Linear Personal API Key there.</p>
          <div className="toolbar-row">
            {app?.getHostCapabilities()?.openLinks && (
              <button type="button" className="btn" onClick={() => {
                void app.openLink({ url: 'https://linear.app/settings/account/security' });
              }}>
                <ExternalLink size={13} aria-hidden="true" />Create Linear API key
              </button>
            )}
            <button type="button" className="btn" disabled={refreshing} onClick={() => {
              setShowKeySettings(false);
              void fetchWithFilters({ ...currentFilters, forceRefresh: true });
            }}>
              <RefreshCw size={13} aria-hidden="true" />Retry connection
            </button>
            {!board?.needsAuth && (
              <button type="button" className="btn" onClick={() => setShowKeySettings(false)}>Back to board</button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const activeTeam = board?.teams.find((t) => t.id === board.activeTeamId);
  const viewerId = board?.viewer?.id;
  const filterCount = [currentFilters.stateId, currentFilters.assigneeId, currentFilters.labelId,
    currentFilters.priority, currentFilters.cycleId, currentFilters.hideSubIssues || undefined]
    .filter((value) => value !== undefined).length;
  const projectChoices = board?.projects ?? [];
  const assigneeChoices = new Map(board?.members.map((member) => [member.id, member]));
  if (board?.viewer) assigneeChoices.set(board.viewer.id, board.viewer);
  for (const issue of board?.issues ?? []) {
    if (issue.assignee) assigneeChoices.set(issue.assignee.id, issue.assignee);
  }
  const selectedCachedDetail = selectedIssue
    ? detailCacheRef.current.get(`${selectedIssue.id}:${selectedIssue.updatedAt}`)
    : undefined;

  return (
    <div className="app-shell">
      <header className="toolbar">
        <div className="toolbar-row toolbar-primary">
          <div className="brand-mark board-identity">
            <h1 className="board-title">Linear Board</h1>
            {activeTeam && board?.teams.length === 1 && (
              <span className="board-team" title={activeTeam.name}>{activeTeam.name}</span>
            )}
            <span className="count-badge">{filteredAndSortedIssues.length}</span>
          </div>

          {board && board.teams.length > 1 && (
            <select
              className="control-select toolbar-team"
              aria-label="Team"
              disabled={refreshing}
              value={board.activeTeamId ?? ''}
              onChange={(e) => applyFilterPatch({ teamId: e.target.value })}
            >
              {board.teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.key} · {t.name}
                </option>
              ))}
            </select>
          )}

          <div className="segmented" role="group" aria-label="View mode">
            <button
              type="button"
              className={`segmented-btn ${viewMode === 'board' ? 'is-active' : ''}`}
              onClick={() => setViewMode('board')}
              aria-label="Board"
              aria-pressed={viewMode === 'board'}
              title="Kanban board view"
            >
              <Columns3 size={12} aria-hidden="true" />
              <span className="toolbar-mode-label">Board</span>
            </button>
            <button
              type="button"
              className={`segmented-btn ${viewMode === 'list' ? 'is-active' : ''}`}
              onClick={() => setViewMode('list')}
              aria-label="List"
              aria-pressed={viewMode === 'list'}
              title="Compact list view"
            >
              <List size={12} aria-hidden="true" />
              <span className="toolbar-mode-label">List</span>
            </button>
          </div>

          <div className="toolbar-spacer" />

          {(updateStatus?.hasUpdate || openPanel === 'update') && (
            <button
              ref={updateButtonRef}
              type="button"
              className="btn toolbar-action btn-accent-soft"
              onClick={() => setOpenPanel(openPanel === 'update' ? null : 'update')}
              aria-label="Plugin updates"
              title={
                updateStatus?.behindCount
                  ? `GitHub update ready (${updateStatus.behindCount} new commit${updateStatus.behindCount > 1 ? 's' : ''})`
                  : 'Sync local plugins'
              }
              aria-expanded={openPanel === 'update'}
              aria-controls={openPanel === 'update' ? 'board-update' : undefined}
            >
              <ArrowUpCircle size={12} aria-hidden="true" />
              <span className="toolbar-action-label">
                {updateStatus?.behindCount
                  ? updateStatus.remoteVersion && updateStatus.remoteVersion !== updateStatus.currentVersion
                    ? `Update v${updateStatus.remoteVersion}`
                    : 'Update'
                  : 'Sync'}
              </span>
            </button>
          )}

          <button
            ref={displayButtonRef}
            type="button"
            className={`btn toolbar-action ${openPanel === 'display' ? 'btn-accent-soft' : ''}`}
            onClick={() => setOpenPanel(openPanel === 'display' ? null : 'display')}
            aria-label="Display"
            title="Display options"
            aria-expanded={openPanel === 'display'}
            aria-controls={openPanel === 'display' ? 'board-display' : undefined}
          >
            <SlidersHorizontal size={12} aria-hidden="true" />
            <span className="toolbar-action-label">Display</span>
          </button>

          <button
            type="button"
            className="btn btn-icon"
            onClick={() =>
              fetchWithFilters({ ...currentFilters, forceRefresh: true })
            }
            disabled={refreshing}
            title="Refresh board"
            aria-label="Refresh board"
          >
            <RefreshCw size={13} className={refreshing ? 'spin' : ''} />
          </button>

          <button
            type="button"
            className="btn toolbar-action"
            onClick={() => setShowKeySettings(true)}
            aria-label="API key"
            title="Where to change your Linear API key"
          >
            <Settings size={13} aria-hidden="true" />
            <span className="toolbar-action-label">API key</span>
          </button>

          <button
            type="button"
            className="btn btn-primary toolbar-action"
            onClick={() => setCreateForStateId(currentFilters.stateId ?? visibleStates[0]?.id ?? '')}
            aria-label="New Issue"
            title="Create issue (C)"
          >
            <Plus size={13} aria-hidden="true" />
            <span className="toolbar-action-label">New Issue</span>
          </button>
        </div>

        <div className="toolbar-row toolbar-secondary">
          {(projectChoices.length > 0 || currentFilters.projectId) && (
            <div className="project-row" role="group" aria-label="Projects">
              <span className="project-row-label">Projects</span>
              <div className="project-strip">
                {projectChoices.map((project) => {
                  const selected = currentFilters.projectId === project.id;
                  return (
                    <button key={project.id} type="button" className={`btn project-button ${selected ? 'btn-accent-soft' : ''}`}
                      aria-pressed={selected} disabled={refreshing} title={project.name}
                      onClick={() => applyFilterPatch({ projectId: selected ? undefined : project.id })}>
                      <span>{project.name}</span>
                      {selected && <X size={12} aria-hidden="true" />}
                    </button>
                  );
                })}
                {currentFilters.projectId && !projectChoices.some((project) => project.id === currentFilters.projectId) && (
                  <button type="button" className="btn btn-accent-soft" disabled={refreshing}
                    onClick={() => applyFilterPatch({ projectId: undefined })}>
                    Clear project filter <X size={12} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="search-wrap">
            <Search size={13} className="search-icon" />
            <input
              ref={searchInputRef}
              type="text"
              className="control-input search-input"
              value={searchDraft}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Search title or ID… (/)"
              aria-label="Search issues"
            />
            {searchDraft && (
              <button
                type="button"
                className="search-clear"
                onClick={() => {
                  handleSearchChange('');
                  if (board?.appliedFilters?.query) {
                    applyFilterPatch({ query: undefined });
                  }
                }}
                aria-label="Clear search"
              >
                <X size={12} />
              </button>
            )}
          </div>

          <button
            ref={filterButtonRef}
            type="button"
            className={`btn ${openPanel === 'filters' || filterCount ? 'btn-accent-soft' : ''}`}
            aria-expanded={openPanel === 'filters'}
            aria-controls={openPanel === 'filters' ? 'board-filters' : undefined}
            onClick={() => setOpenPanel(openPanel === 'filters' ? null : 'filters')}
          >
            <Funnel size={12} aria-hidden="true" />
            Filters{filterCount > 0 && <span className="count-badge">{filterCount}</span>}
          </button>
        </div>

        {openPanel === 'filters' && (
          <div id="board-filters" ref={panelRef} className="board-controls" tabIndex={-1} role="group" aria-label="Issue filters">
            <label className="board-control">
              Status
              <select className="control-select" disabled={refreshing} value={currentFilters.stateId ?? ''}
                onChange={(e) => applyFilterPatch({ stateId: e.target.value || undefined })}>
                <option value="">Any status</option>
                {visibleStates.map((state) => <option key={state.id} value={state.id}>{state.name}</option>)}
              </select>
            </label>
            <label className="board-control">
              Assignee
              <select className="control-select" disabled={refreshing}
                value={currentFilters.assigneeId === null ? 'unassigned' : currentFilters.assigneeId ?? ''}
                onChange={(e) => applyFilterPatch({ assigneeId: e.target.value === 'unassigned' ? null : e.target.value || undefined })}>
                <option value="">Anyone</option>
                <option value="unassigned">Unassigned</option>
                {Array.from(assigneeChoices.values()).map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.id === viewerId ? 'Me' : member.displayName || member.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="board-control">
              Priority
              <select className="control-select" disabled={refreshing} value={currentFilters.priority ?? ''}
                onChange={(e) => applyFilterPatch({ priority: e.target.value === '' ? undefined : Number(e.target.value) })}>
                <option value="">Any priority</option>
                {PRIORITIES.map((priority) => <option key={priority} value={priority}>{PRIORITY_META[priority].label}</option>)}
              </select>
            </label>
            {((board?.labels.length ?? 0) > 0 || currentFilters.labelId) && (
              <label className="board-control">
                Label
                <select className="control-select" disabled={refreshing} value={currentFilters.labelId ?? ''}
                  onChange={(e) => applyFilterPatch({ labelId: e.target.value || undefined })}>
                  <option value="">Any label</option>
                  {board?.labels.map((label) => <option key={label.id} value={label.id}>{label.name}</option>)}
                </select>
              </label>
            )}
            {((board?.cycles.length ?? 0) > 0 || currentFilters.cycleId) && (
              <label className="board-control">
                Cycle
                <select className="control-select" disabled={refreshing} value={currentFilters.cycleId ?? ''}
                  onChange={(e) => applyFilterPatch({ cycleId: e.target.value || undefined })}>
                  <option value="">Any cycle</option>
                  {board?.cycles.map((cycle) => (
                    <option key={cycle.id} value={cycle.id}>
                      {cycle.isActive ? 'Active · ' : ''}{cycle.name || `Cycle ${cycle.number}`}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="board-control board-control-check">
              <input type="checkbox" checked={Boolean(currentFilters.hideSubIssues)} disabled={refreshing}
                onChange={(e) => applyFilterPatch({ hideSubIssues: e.target.checked })} />
              Hide sub-issues
            </label>
            {filterCount > 0 && (
              <button type="button" className="btn btn-ghost" disabled={refreshing}
                onClick={() => applyFilterPatch({ stateId: undefined, assigneeId: undefined, priority: undefined,
                  labelId: undefined, cycleId: undefined, hideSubIssues: undefined })}>
                <X size={12} aria-hidden="true" /> Clear filters
              </button>
            )}
          </div>
        )}

        {openPanel === 'display' && (
          <div id="board-display" ref={panelRef} className="board-controls" tabIndex={-1} role="group" aria-label="Display options">
            <label className="board-control">
              Group by
              <select className="control-select" value={groupMode} onChange={(e) => setGroupMode(e.target.value as GroupMode)}>
                <option value="status">Status</option>
                <option value="priority">Priority</option>
                <option value="assignee">Assignee</option>
                <option value="none">No grouping</option>
              </select>
            </label>
            <label className="board-control">
              Order by
              <select className="control-select" value={sortMode} onChange={(e) => setSortMode(e.target.value as SortMode)}>
                <option value="updated">Last updated</option>
                <option value="priority">Priority</option>
                <option value="created">Created date</option>
                <option value="due">Due date</option>
              </select>
            </label>
            <label className="board-control board-control-check">
              <input type="checkbox" checked={reverseOrder} onChange={(e) => setReverseOrder(e.target.checked)} />
              Reverse order
            </label>
            <label className="board-control board-control-check">
              <input type="checkbox" checked={Boolean(currentFilters.includeCompleted)} disabled={refreshing}
                onChange={(e) => applyFilterPatch({ includeCompleted: e.target.checked,
                  stateId: !e.target.checked && visibleStates.some((state) => state.id === currentFilters.stateId &&
                    (state.type === 'completed' || state.type === 'canceled')) ? undefined : currentFilters.stateId })} />
              Show done &amp; canceled
            </label>
            <label className="board-control board-control-check">
              <input type="checkbox" checked={hideEmptyCols} onChange={(e) => setHideEmptyCols(e.target.checked)} />
              Hide empty groups
            </label>
            <div className="update-footer">
              <span className="update-version-meta">
                v{BOARD_VERSION}
                {updateStatus?.hasUpdate ? ' · Update ready' : updateStatus?.supported ? ' · Up to date' : ''}
              </span>
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                disabled={checkingUpdate || applyingUpdate}
                onClick={() => {
                  setOpenPanel('update');
                  void checkForUpdates(true, true);
                }}
              >
                <RefreshCw size={11} className={checkingUpdate ? 'spin' : ''} aria-hidden="true" />
                Check updates
              </button>
            </div>
          </div>
        )}

        {openPanel === 'update' && (
          <div id="board-update" ref={panelRef} className="board-controls update-panel" tabIndex={-1} role="group" aria-label="Plugin updates">
            <div className="update-header">
              <strong>Plugin Updates</strong>
              <span className="count-badge">v{BOARD_VERSION}</span>
            </div>
            {checkingUpdate && !updateStatus ? (
              <div className="update-note">Checking GitHub…</div>
            ) : updateStatus ? (
              <>
                <div className="update-summary">
                  {updateStatus.behindCount > 0 ? (
                    <>
                      <div>
                        <strong>{updateStatus.behindCount}</strong> new commit{updateStatus.behindCount > 1 ? 's' : ''} on GitHub
                        {updateStatus.localCommit && updateStatus.remoteCommit && (
                          <span className="update-commits"> ({updateStatus.localCommit} → {updateStatus.remoteCommit})</span>
                        )}
                      </div>
                      {updateStatus.latestSubject && (
                        <div className="update-subject" title={updateStatus.latestSubject}>
                          {updateStatus.latestSubject}
                        </div>
                      )}
                    </>
                  ) : updateStatus.localOutOfSync ? (
                    <div>Local repo is up to date, but installed plugin files need syncing.</div>
                  ) : (
                    <div>Up to date with GitHub ({updateStatus.localCommit ?? 'main'}).</div>
                  )}
                </div>

                {updateStatus.supported && (
                  <div className="update-hosts">
                    <div className="update-host-row">
                      <span>Antigravity</span>
                      <span className={updateStatus.hosts.antigravity.outOfSync ? 'update-badge-warn' : 'update-badge-ok'}>
                        {!updateStatus.hosts.antigravity.installed
                          ? 'Not installed'
                          : updateStatus.hosts.antigravity.outOfSync
                            ? `v${updateStatus.hosts.antigravity.version} · Needs sync`
                            : `v${updateStatus.hosts.antigravity.version} · Synced`}
                      </span>
                    </div>
                    <div className="update-host-row">
                      <span>Codex</span>
                      <span className={updateStatus.hosts.codex.outOfSync ? 'update-badge-warn' : 'update-badge-ok'}>
                        {!updateStatus.hosts.codex.installed
                          ? updateStatus.hosts.codex.pointsElsewhere ? 'Points elsewhere' : 'Not installed'
                          : updateStatus.hosts.codex.pointsElsewhere
                            ? `v${updateStatus.hosts.codex.version} · Other path`
                            : updateStatus.hosts.codex.outOfSync
                              ? `v${updateStatus.hosts.codex.version} · Needs sync`
                              : `v${updateStatus.hosts.codex.version} · Synced`}
                      </span>
                    </div>
                  </div>
                )}

                {updateStatus.isDirty && updateStatus.behindCount > 0 && (
                  <div className="update-warning">
                    Local uncommitted changes detected. Commit or stash them in the repo before pulling from GitHub.
                  </div>
                )}

                {updateStatus.error && (
                  <div className="update-warning">{updateStatus.error}</div>
                )}

                <div className="update-actions">
                  {updateStatus.hasUpdate && updateStatus.supported && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={applyingUpdate || checkingUpdate || (updateStatus.behindCount > 0 && updateStatus.isDirty)}
                      onClick={() => void handleApplyUpdate()}
                    >
                      <RefreshCw size={12} className={applyingUpdate ? 'spin' : ''} aria-hidden="true" />
                      {applyingUpdate
                        ? 'Updating…'
                        : updateStatus.behindCount > 0
                          ? 'Pull & Sync Both'
                          : 'Sync Plugins'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={checkingUpdate || applyingUpdate}
                    onClick={() => void checkForUpdates(true, false)}
                  >
                    <RefreshCw size={12} className={checkingUpdate ? 'spin' : ''} aria-hidden="true" />
                    Check again
                  </button>
                </div>
              </>
            ) : null}
          </div>
        )}
      </header>

      <main className="board-viewport">
        {viewMode === 'board' ? (
          <div className="kanban-track">
            {groups.map(({ id, name, state, priority, issues: cards }) => {
              const isDrop = dropStateId === id;
              const isCollapsed = collapsedGroupIds.has(id);
              const icon = state ? <StateIcon type={state.type} color={state.color} size={15} />
                : priority !== undefined ? <PriorityIcon priority={priority} /> : null;

              return (
                <section
                  key={id}
                  className={`kanban-col ${isDrop ? 'is-drop-target' : ''} ${isCollapsed ? 'is-collapsed' : ''}`}
                  onDragOver={(e) => {
                    if (!state || !dragIssueId) return;
                    e.preventDefault();
                    if (dropStateId !== id) setDropStateId(id);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                      setDropStateId(null);
                    }
                  }}
                  onDrop={(e) => {
                    if (!state || !dragIssueId) return;
                    e.preventDefault();
                    setDropStateId(null);
                    const droppedId =
                      e.dataTransfer.getData('text/plain') || dragIssueId;
                    setDragIssueId(null);
                    if (!droppedId || !board) return;
                    const issue = board.issues.find((it) => it.id === droppedId);
                    if (issue) void moveIssueToState(issue, state);
                  }}
                >
                  {isCollapsed ? (
                    <button type="button" className="collapsed-rail" onClick={() => toggleGroup(id)}
                      aria-label={`Expand ${name} (${cards.length})`}>
                      <ChevronRight size={13} color="var(--text-tertiary)" />
                      {icon}
                      <span className="col-count">{cards.length}</span>
                      <span className="collapsed-label">{name}</span>
                    </button>
                  ) : <>
                  <div className="col-header">
                    {icon}
                    <span className="col-title">{name}</span>
                    <span className="col-count">{cards.length}</span>
                    <div className="col-actions">
                      <button
                        type="button"
                        className="col-icon-btn"
                        onClick={() => toggleGroup(id)}
                        title={`Collapse ${name}`}
                        aria-label={`Collapse ${name}`}
                      >
                        <ChevronLeft size={13} />
                      </button>
                      {state && <button
                        type="button"
                        className="col-icon-btn"
                        onClick={() => setCreateForStateId(state.id)}
                        title={`New issue in ${state.name}`}
                        aria-label={`New issue in ${state.name}`}
                      >
                        <Plus size={14} />
                      </button>}
                    </div>
                  </div>

                  <div className="col-cards">
                    {isDrop && (
                      <div className="drop-hint">Move to {name}</div>
                    )}
                    {cards.length === 0 && !isDrop ? (
                      <div className="col-empty">{state ? 'No issues · drop here' : 'No issues'}</div>
                    ) : (
                      cards.map((issue) => (
                        <IssueCard
                          key={issue.id}
                          issue={issue}
                          isSelected={selectedIssue?.id === issue.id}
                          isDragging={dragIssueId === issue.id}
                          onSelect={handleSelectIssue}
                          onDragStart={state ? handleCardDragStart : undefined}
                          onDragEnd={state ? handleCardDragEnd : undefined}
                        />
                      ))
                    )}
                  </div>
                  </>}
                </section>
              );
            })}
          </div>
        ) : (
          <div className="list-container">
            {groups.map(({ id, name, state, priority, issues: rows }) => {
              if (rows.length === 0) return null;

              return (
                <section key={id} className="list-group">
                  <div className="list-group-header">
                    {state && <StateIcon type={state.type} color={state.color} />}
                    {priority !== undefined && <PriorityIcon priority={priority} />}
                    <span className="col-title">{name}</span>
                    <span className="col-count">{rows.length}</span>
                    {state && <button
                      type="button"
                      className="col-icon-btn"
                      style={{ marginLeft: 'auto' }}
                      onClick={() => setCreateForStateId(state.id)}
                      aria-label={`New issue in ${state.name}`}
                    >
                      <Plus size={14} />
                    </button>}
                  </div>
                  {rows.map((issue) => (
                    <IssueListRow
                      key={issue.id}
                      issue={issue}
                      onSelect={handleSelectIssue}
                    />
                  ))}
                </section>
              );
            })}
          </div>
        )}

        {!refreshing && filteredAndSortedIssues.length === 0 && (
          <p className="board-empty" role="status">No issues match this view.</p>
        )}

        {board?.hasNextPage && board.endCursor && (
          <div style={{ padding: '10px 12px 18px', display: 'flex', justifyContent: 'center' }}>
            <button
              type="button"
              className="btn"
              onClick={() =>
                fetchWithFilters(currentFilters, board.endCursor ?? undefined)
              }
              disabled={refreshing}
            >
              Load more issues
            </button>
          </div>
        )}
      </main>

      {toast && (
        <div className={`toast-float toast-${toast.tone}`} role="status">
          <span>{toast.text}</span>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            style={{ width: 20, height: 20 }}
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
          >
            <X size={12} />
          </button>
        </div>
      )}

      {app && board && selectedIssue && (
        <IssueDrawer
          app={app}
          issueSummary={selectedIssue}
          cachedDetail={selectedCachedDetail}
          board={board}
          canGoBack={issueHistory.length > 0}
          onGoBack={() => {
            const prev = issueHistory[issueHistory.length - 1];
            if (!prev) return;
            setIssueHistory((h) => h.slice(0, -1));
            setSelectedIssue(prev);
          }}
          onClose={() => {
            setSelectedIssue(null);
            setIssueHistory([]);
          }}
          onIssueUpdated={handleIssueUpdated}
          onDetailLoaded={handleDetailLoaded}
          onSelectIssueId={(id) => {
            setIssueHistory((h) => [...h, selectedIssue]);
            const match = board.issues.find((i) => i.id === id);
            if (match) {
              setSelectedIssue(match);
            } else {
              setSelectedIssue({ ...selectedIssue, id, identifier: '…', title: 'Loading…' });
            }
          }}
          onNotify={notify}
        />
      )}

      {app && board && createForStateId !== null && (
        <CreateIssueModal
          app={app}
          board={board}
          initialStateId={createForStateId || undefined}
          onClose={() => setCreateForStateId(null)}
          onCreated={handleIssueCreated}
          onError={(msg) => notify(msg, 'error')}
        />
      )}
    </div>
  );
}
