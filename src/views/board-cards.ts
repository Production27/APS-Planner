// What one card on the Board shows, and who may see it. board-card.tsx draws it.
import { formatDate } from '../utils/date';
import type { BoardCard } from '../core/types';
import { findJob, isFinishedColumnId } from '../core/models';
import { isJobVisibleToMe } from '../core/jobs';
import { safeFolderLink } from './job-folder';
import { tintedTextColor, JOB_NAME_CONTRAST } from '../utils/color';
import { hasMinTier } from '../auth/permissions';
import { designPct, stagePct, cardProgress } from '../app/progress';
import { stageItems } from '../core/checklist';
import { CUSTOM_FIELD_DEFS } from './custom-fields';
import { ensureCardChecklists, isChecklistStageVisibleToMe } from './checklist';
import { displayNameForUsername } from '../app/user-roster';
import type { BoardCardProps, CardDueBadge, CardStalledBadge, CardMetaLine, CardChecklistBadge } from './board-card';
import { DEFAULT_STALLED_AFTER_DAYS } from '../core/constants';
import { moveCardToColumn, handleCardDragStart, handleCardDragEnd } from './board-drag';
import { openEditCard } from './board-card-form';
import { reconnectCard } from './board-column-settings';

// A dark-mode card's real fill (body.dark-mode .board-card is #2a2a2a),
// nudged lighter for hover, for the contrast math on job-name titles.
const BOARD_CARD_DARK_BG = '#303030';

// A job's card follows it into the archive — same as it's already hidden
// from the Gantt/Calendar/Job Manager once archived, it shouldn't keep
// occupying a spot on the board. Restoring the job brings it back.
export function isCardFromArchivedJob(card: BoardCard): boolean {
  if (!card.jobId) return false;
  const found = findJob(card.jobId);
  return !!(found && found.job.archived);
}

// See isJobVisibleToMe() — same job-membership filter, resolved from a
// board card back to its owning job. A card with no jobId, or one that
// doesn't resolve to a real job, fails OPEN (stays visible) rather than
// silently vanishing from the board — same reasoning as
// isCardFromArchivedJob()'s own early return for that case.
export function isCardVisibleToMe(card: BoardCard): boolean {
  if (!card.jobId) return true;
  const found = findJob(card.jobId);
  if (!found) return true;
  return isJobVisibleToMe(found.job);
}

// What one Board card shows, for the Board
// tab's col-body-<id> (see renderBoard() in board.ts): a stable,
// persistent container Preact can diff against across renders — see
// board-card.tsx's own header comment for why that's safe even with
// native HTML5 drag-and-drop.
export function buildCardProps(card: BoardCard, stalledFloors?: Record<string, number>): BoardCardProps {
  const hasOverride = !!(card.manualColumn && card.manualColumnUntil && Date.now() < card.manualColumnUntil);
  const overrideTitle = hasOverride
    ? 'Manually placed — auto-sync resumes at ' + formatDate(new Date(card.manualColumnUntil!), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : '';

  let dueBadge: CardDueBadge | null = null;
  if (card.due) {
    const isOverdue = !isFinishedColumnId(card.column) && new Date(card.due + 'T00:00:00') < new Date(new Date().toDateString());
    const dueLabel = formatDate(new Date(card.due + 'T00:00:00'), { month: 'short', day: 'numeric' });
    dueBadge = { overdue: isOverdue, label: dueLabel };
  }

  // Time-in-stage, not a due date — see buildHomeStalledRows() for the
  // matching Home widget. Skipped on a finished-trigger column for the
  // same reason the overdue badge above is: a job that's already done
  // sitting in Complete isn't "stalled," it's just parked. thresholdDays
  // comes from computeColumnStalledFloors() (see home.ts) when the caller
  // passed it — the admin-configured floor raised to this column's own
  // current median dwell time, so a column where long dwell is simply
  // normal doesn't badge nearly every card in it. Falls back to the
  // plain configured floor if no floors map was passed in.
  let stalledBadge: CardStalledBadge | null = null;
  if (card.columnEnteredAt && !isFinishedColumnId(card.column)) {
    const col = BOARD_COLUMNS.find((c) => c.id === card.column);
    const configuredThresholdDays = (col && col.stalledAfterDays) || DEFAULT_STALLED_AFTER_DAYS;
    const thresholdDays = (stalledFloors && stalledFloors[card.column]) || configuredThresholdDays;
    const daysInStage = Math.floor((Date.now() - card.columnEnteredAt) / 86400000);
    if (daysInStage >= thresholdDays) {
      stalledBadge = { title: daysInStage + ' days in this board', label: daysInStage + 'd stalled' };
    }
  }

  // Plain "Label: value" text rows (Trello-style) instead of icon
  // pills/badges — driven straight off CUSTOM_FIELD_DEFS so a field's
  // label here always matches its label in the Team/Custom Fields forms.
  // 'members' is skipped (would be a long name list, not a fit for a
  // single line on the card face).
  const cf = card.customFields || {};
  const metaLines: CardMetaLine[] = [];
  CUSTOM_FIELD_DEFS.forEach((def) => {
    if (def.key === 'members' || def.type === 'link') return; // the folder is an icon (folderLink), never its address
    let val = cf[def.key] as string;
    if (!val) return;
    if (def.type === 'user-select') val = displayNameForUsername(val);
    metaLines.push({ label: def.label, value: val });
  });

  // Current stage's checklist only.
  ensureCardChecklists(card);
  const stageCol = BOARD_COLUMNS.find((c) => c.id === card.column);
  let checklist = stageItems(card, card.column, stageCol);
  // A stage assigned to someone else (see setMyChecklistStageAssignee()) is
  // private — no badge leaking its progress to viewers who can't open it.
  if (!isChecklistStageVisibleToMe(card.checklistAssignees, card.column)) checklist = [];
  // Sub-items count toward this badge too — see My Checklist's own
  // matching per-item rendering.
  const allDoneFlags = checklist.reduce((acc: boolean[], i) => acc.concat([i.done], (i.subItems || []).map((s) => s.done)), []);
  let checklistBadge: CardChecklistBadge | null = null;
  if (allDoneFlags.length) {
    const doneCount = allDoneFlags.filter(Boolean).length;
    checklistBadge = { complete: doneCount === allDoneFlags.length, label: doneCount + '/' + allDoneFlags.length };
  }

  const attachments = card.attachments || [];

  // Same de-chromed treatment as the Gantt's own job-name labels (see
  // rowLabelColors() in gantt-left-panel.ts) — plain text in the job's own
  // (contrast-adjusted) color instead of a flat var(--text), so a card
  // reads as "this job" at a glance the same way its Gantt row/bar do.
  // Reference backgrounds are this card's own actual background in each
  // theme (--card light, and the lightened dark-mode .board-card tone —
  // see body.dark-mode .board-card in styles/) rather than a generic
  // approximation, since a board card (unlike the Gantt panel) is a flat,
  // non-translucent fill.
  // The stage the card is in, while it is Cut or Panel: how far that stage is (app/progress.ts).
  const cardStage = stageCol ? String(stageCol.label || '') : '';
  const cardDesign = designPct(card, stageCol);
  const cardPct = cardDesign !== null ? cardDesign : stagePct(cardProgress(card.jobId, card.phaseId), cardStage);
  const titleColor = card.color || '#3949ab';
  const titleColorLight = tintedTextColor(titleColor, '#ffffff', JOB_NAME_CONTRAST);
  const titleColorDark = tintedTextColor(titleColor, BOARD_CARD_DARK_BG, JOB_NAME_CONTRAST);

  return {
    id: String(card.id),
    manualOverride: hasOverride,
    draggable: hasMinTier('editor'),
    titleColorLight,
    titleColorDark,
    title: hasOverride ? overrideTitle : undefined,
    overrideBadge: hasOverride ? { title: overrideTitle + '. Click to reconnect now.', onClick: () => reconnectCard(card.id) } : null,
    cardTitle: card.title || '',
    pctLabel: cardPct !== null ? cardPct + '%' : undefined,
    pctTitle: cardPct !== null ? cardStage + ' ' + cardPct + '%' : undefined,
    metaLines,
    dueBadge,
    stalledBadge,
    checklistBadge,
    attachmentsLabel: attachments.length ? String(attachments.length) : null,
    folderLink: safeFolderLink(cf.jobFolder) || undefined,
    moveSelectOptions: BOARD_COLUMNS.map((col) => ({ id: col.id, label: col.label })),
    moveSelectValue: card.column,
    onMoveChange: (newColumnId: string) => moveCardToColumn(card.id, newColumnId),
    onOpen: () => openEditCard(card.id),
    // Opening the edit modal is the primary interaction and has its own
    // keyboard path independent of the drag gesture (dragging itself
    // stays mouse/touch-only — the mobile "Move to" <select> is the
    // existing keyboard-reachable way to change a card's column) — see
    // BoardCard's own onKeyDown in board-card.tsx.
    onDragStart: handleCardDragStart,
    onDragEnd: handleCardDragEnd,
    ariaLabel: 'Open ' + (card.title || 'card'),
  };
}
