// Entry point for the esbuild bundle (see package.json's "build" script).
// The bundle is one IIFE, so nothing in it is visible to the page unless it
// is put on window here. src/ files import what they need from each other;
// only the three groups below need a window name. Add a name to a group only
// when something in that group really calls it.
import { genId, safeJsonParse } from './utils/id';
import {
  getDaysDiff, toIsoDate, addMonths, getBusinessDaysDiff, addBusinessDays, formatTimeLabel, timeToMinutes,
  formatDate,
} from './utils/date';
import { darkenColor, softenColor } from './utils/color';
import { escapeHtml } from './utils/html';
import { openModal, showToast, toggleMsDropdown, msSetAll } from './utils/ui';
import { checkForNewerVersion } from './app/version-check';
import './app/offline';
import { checkMaintenanceStatus, toggleMaintenancePanel } from './app/maintenance';
import { reportClientError } from './app/error-reporting';
import { toggleSettingsMenu, toggleAccountMenu, showSettingsTab } from './app/settings-menu';
import './app/page-controls';
import { toggleDarkMode, updateThemePreview } from './app/theme';
import {
  tutorialStateKey, getTutorialState, saveTutorialState, maybeShowTutorialPrompt, tutorialNotifShow,
  tutorialNotifLater, tutorialNotifNever, openTutorialSlides, closeTutorialSlides, tutorialSlideBack,
  tutorialSlideNext, tutorialSlideSkip, findNextCoachmarkIndex, openCoachmarkTour, closeCoachmarkTour,
  coachmarkBack, coachmarkNext,
} from './app/onboarding';
import { openBackupsModal, triggerBackupNow, restoreBackupFile } from './app/backups';
import { openErrorsModal } from './app/errors';
import {
  openManageUsersModal, onUserFormTierChange, showAddUserForm, submitUserForm, resetUserPasswordUI,
  removeUserUI, changeMyPasswordUI,
} from './app/users-admin';
import { ensureUserRosterLoaded } from './app/user-roster';
import { stagePct, designPct } from './app/progress';
import { toggleActivitySidebar } from './app/activity-log';
import {
  findJob, findTask, getJobPhases, getPhaseSubUnits, getPhaseCard, getJobCards, getPrimaryPhaseCard,
  isFinishedColumn,
} from './core/models';
import { getChecklistForStageInProject } from './core/checklist';
import {
  ensureJobTasksMatchColumns, dedupeTaskIdsAcrossPhases, splitJobIntoPhases, addJobPhase,
  splitPhaseIntoSubPhases, addPhaseSubUnit, ensureJobHasCards, migrateOrphanedCards, deriveColumnForTasks,
  setCardColumn, isJobVisibleToMe, getVisibleJobs, isJobFinished,
} from './core/jobs';
import {
  saveProjects, flushProjectsToLocalCache, getActiveProject, switchProject, enforceProjectScopeForRole,
  loadActiveProjectData, saveActiveProject, toggleProject, updateProjectToggle, renderAll,
  applyPermissionGating, saveJobs, saveBoardCards, saveHeader, isLinkEnabledLocally, saveBoardColumns,
  saveCalendarEvents,
} from './app/project';
import { mergeTombstones, hideFreshLoadOverlay, init, boot } from './app/boot';
import { handleColumnDrop, moveCardToColumn } from './views/board-drag';
import {
  addBoardColumn, deleteBoardColumn, renameBoardColumn, DEFAULT_TASK_DURATION_DAYS,
} from './views/board-columns';
import { isCardFromArchivedJob, isCardVisibleToMe } from './views/board-cards';
import {
  openWorkflowItemsModal, toggleWorkflowItemColorPanel, changeWorkflowItemColor, addWorkflowItem,
  removeWorkflowItem, handleColorSwatchKeydown, BOARD_COLOR_PRESETS,
} from './views/board-workflow-items';
import {
  openEditCard, closeCardModal, flushCardAutosave, deleteCardFromModal, handleAttachmentUpload,
  removeAttachment,
} from './views/board-card-form';
import { scrollToBoardColumn } from './views/board-workflow-strip';
import {
  isDarkColor, toggleColSettings, changeColumnColor, toggleColumnScheduleVisibility, toggleColumnScheduleSync,
  toggleColumnFinishedTrigger, setColumnWorkflowItem, toggleColumnAutoAssignChecklist,
  setColumnChecklistAssignee, setColumnDefaultDuration, setColumnStalledThreshold, reconnectCard,
} from './views/board-column-settings';
import { renderBoard } from './views/board';
import { API_BASE_URL, COLOR_PRESETS, DEFAULT_BOARD_COLUMNS, ARCHIVE_CUTOFF_DAYS } from './core/constants';
import {
  getCalendarEventOccurrences, isCalendarEventVisibleToMe, ensureCalendarEventIds,
} from './views/calendar-events';
import {
  openAddCalendarEvent, openEditCalendarEvent, toggleRepeatUntilField, toggleCalendarEventVisibilityFields,
  updateCalendarEventColorSwatch, saveCalendarEventFromModal, deleteCalendarEventFromModal,
} from './views/calendar-event-form';
import { openDayView } from './views/calendar-day';
import { handleCalBarMouseDown, applyCalBarMouseMove, handleCalBarMouseUp } from './views/calendar-drag';
import { setCalendarView, calendarPrev, calendarNext, calendarToday, renderCalendar } from './views/calendar';
import { cascadeShiftLaterTasks } from './core/schedule';
import {
  startBarResizeRight, startBarResizeLeft, onBarResizeEnd, startTickResize, onTickResizeEnd, startBarMove,
  onBarMoveEnd,
} from './views/gantt-drag';
import { collapseAllGantt } from './views/gantt-view-state';
import { computeDateRange } from './views/gantt-dates';
import { buildVisibleTaskRows } from './views/gantt-rows';
import { zoomIn, zoomOut, resetZoom, fitToView } from './views/gantt-zoom';
import { scrollToToday } from './views/gantt-scroll';
import { DUE_MARKER_TASK_ID, flattenJobs, buildCalendarJobRows } from './views/job-rows';
import { renderGantt } from './views/gantt';
import {
  presenceHeartbeat, presenceAvatarColor, presenceInitials, presenceAnimDelay, renderPresenceAvatars,
} from './sync/presence';
import { isBusyEditing, handleRoomOpen, handleRoomClose } from './sync/connection';
import {
  queueSharedSync, flushPendingRoomPush, flushPendingSync, hasPendingWriteForProject, pushRoomState,
  pendingWrites, deleteCardFromShared, deleteCalendarEventFromShared, logActivity,
} from './sync/outbound';
import { handleRoomMessage } from './sync/inbound';
import {
  ensureCardChecklists, normalizeChecklistAssignees, isChecklistStageVisibleToMe,
  getOpenChecklistItemsForCard, openManageColumnChecklist, closeManageColumnChecklist,
  addColumnChecklistDefaultItem, removeColumnChecklistDefaultItem, buildMyChecklistRows,
  toggleMyChecklistHideDone, onMyChecklistContextChange, addMyChecklistItemFromBar, renderMyChecklist,
  toggleMyChecklistItemDone, toggleMyChecklistSubItemDone, addMyChecklistSubItem, deleteMyChecklistSubItem,
  addMyChecklistItem, deleteMyChecklistItem, setMyChecklistItemAssignee, setMyChecklistStageAssignee,
} from './views/checklist';
import { postJobComment, handleJobCommentKey } from './views/job-comments';
import {
  renderJobList, filterJobList, updateJobCount, archiveJob, restoreJob, openArchivedJobsModal,
  refreshArchivedJobsListIfOpen, duplicateJob, promptDeleteJob, executeDelete,
} from './views/job-list';
import {
  selectJobPhase, splitJobIntoPhasesUI, addJobPhaseUI, renameJobPhaseUI, deleteJobPhaseUI, selectJobSubPhase,
  splitPhaseIntoSubPhasesUI, addPhaseSubUnitUI, renameSubPhaseUI, deleteSubPhaseUI, openJobLinkPickerUI,
  cancelJobLinkPickerUI, pickJobLinkProjectUI, confirmJobLinkUI, toggleJobLinkEnabledUI, unlinkJobUI,
  addNewJob, editJob, refreshJobFormIfOpen, flushAutoSaveJobForm, cancelEdit, updateJobColorSwatch,
  handleJobAttachmentUpload, removeJobAttachment,
} from './views/job-form';
import {
  getActiveTab, switchTabMorphed, switchTab, toggleJobRail, setMobileView, buildHomeOverdueRows,
  buildHomeStalledRows, buildHomeStageSummary, renderHomeDashboard,
} from './views/home';
import { toggleJobChat, buildJobChatFeed, addChatReply } from './views/job-chat';
import { createProject } from './app/projects-admin';
import {
  addFieldOption, CUSTOM_FIELD_DEFS, renderFieldDefHtml, openManageFields, closeManageFields,
  removeFieldOption,
} from './views/custom-fields';
import { MAX_ATTACHMENT_SIZE } from './views/attachments';

// Called by index.html: its inline script, its on...="" attributes, and the
// ones src/ files write into the HTML they build.
Object.assign(window, {
  genId, safeJsonParse, scrollToBoardColumn, toggleMsDropdown, msSetAll, onUserFormTierChange,
  updateThemePreview, tutorialNotifShow, tutorialNotifLater, tutorialNotifNever, tutorialSlideBack,
  tutorialSlideNext, tutorialSlideSkip, closeCoachmarkTour, coachmarkBack, coachmarkNext,
  toggleWorkflowItemColorPanel, changeWorkflowItemColor, addWorkflowItem, removeWorkflowItem,
  handleColorSwatchKeydown, saveHeader, pickJobLinkProjectUI, boot, handleAttachmentUpload, removeAttachment,
  addFieldOption, handleJobCommentKey, filterJobList, selectJobPhase, splitJobIntoPhasesUI, addJobPhaseUI,
  renameJobPhaseUI, deleteJobPhaseUI, selectJobSubPhase, splitPhaseIntoSubPhasesUI, addPhaseSubUnitUI,
  renameSubPhaseUI, deleteSubPhaseUI, openJobLinkPickerUI, cancelJobLinkPickerUI, confirmJobLinkUI,
  toggleJobLinkEnabledUI, unlinkJobUI, updateJobColorSwatch, handleJobAttachmentUpload, removeJobAttachment,
  toggleRepeatUntilField, toggleCalendarEventVisibilityFields, updateCalendarEventColorSwatch,
  toggleMyChecklistHideDone, onMyChecklistContextChange, addMyChecklistItemFromBar,
});

// Called by their bare name from the src/sync files
// (declared in shared-globals.d.ts or at the top of those files).
Object.assign(window, {
  flushCardAutosave, saveProjects, flushProjectsToLocalCache, getActiveProject, enforceProjectScopeForRole,
  loadActiveProjectData, updateProjectToggle, mergeTombstones, hideFreshLoadOverlay, API_BASE_URL,
  DEFAULT_BOARD_COLUMNS, updateJobCount, refreshArchivedJobsListIfOpen, refreshJobFormIfOpen,
  flushAutoSaveJobForm, handleRoomMessage, renderHomeDashboard, CUSTOM_FIELD_DEFS,
});

// Only the test suite uses these.
Object.assign(window, {
  renderAll, editJob, pendingWrites, getDaysDiff, toIsoDate, formatDate, addMonths, getBusinessDaysDiff,
  addBusinessDays, formatTimeLabel, timeToMinutes, darkenColor, softenColor, findJob, findTask, getJobPhases,
  getPhaseSubUnits, getPhaseCard, getJobCards, getPrimaryPhaseCard, handleColumnDrop, moveCardToColumn,
  addBoardColumn, deleteBoardColumn, renameBoardColumn, isCardFromArchivedJob, isCardVisibleToMe, escapeHtml,
  openModal, showToast, checkMaintenanceStatus, toggleMaintenancePanel, reportClientError, openBackupsModal,
  triggerBackupNow, restoreBackupFile, openErrorsModal, openManageUsersModal, showAddUserForm, submitUserForm,
  resetUserPasswordUI, removeUserUI, changeMyPasswordUI, ensureUserRosterLoaded, stagePct, designPct,
  toggleActivitySidebar, toggleSettingsMenu, toggleAccountMenu, showSettingsTab, toggleDarkMode,
  tutorialStateKey, getTutorialState, saveTutorialState, maybeShowTutorialPrompt, openTutorialSlides,
  closeTutorialSlides, findNextCoachmarkIndex, openCoachmarkTour, openWorkflowItemsModal, openEditCard,
  closeCardModal, deleteCardFromModal, renderBoard, isDarkColor, toggleColSettings, changeColumnColor,
  toggleColumnScheduleVisibility, toggleColumnScheduleSync, toggleColumnFinishedTrigger,
  setColumnWorkflowItem, toggleColumnAutoAssignChecklist, setColumnChecklistAssignee,
  setColumnDefaultDuration, setColumnStalledThreshold, reconnectCard, ensureJobTasksMatchColumns,
  dedupeTaskIdsAcrossPhases, splitJobIntoPhases, addJobPhase, splitPhaseIntoSubPhases, addPhaseSubUnit,
  ensureJobHasCards, migrateOrphanedCards, deriveColumnForTasks, setCardColumn, isJobVisibleToMe,
  getVisibleJobs, isJobFinished, switchProject, saveActiveProject, toggleProject, applyPermissionGating,
  saveJobs, saveBoardCards, isLinkEnabledLocally, init, renderFieldDefHtml, MAX_ATTACHMENT_SIZE,
  openManageFields, closeManageFields, removeFieldOption, BOARD_COLOR_PRESETS, DEFAULT_TASK_DURATION_DAYS,
  COLOR_PRESETS, ARCHIVE_CUTOFF_DAYS, postJobComment, renderJobList, archiveJob, restoreJob,
  openArchivedJobsModal, duplicateJob, promptDeleteJob, executeDelete, addNewJob, cancelEdit,
  getCalendarEventOccurrences, isCalendarEventVisibleToMe, ensureCalendarEventIds, openAddCalendarEvent,
  openEditCalendarEvent, saveCalendarEventFromModal, deleteCalendarEventFromModal, setCalendarView,
  calendarPrev, calendarNext, calendarToday, renderCalendar, openDayView, handleCalBarMouseDown,
  applyCalBarMouseMove, handleCalBarMouseUp, cascadeShiftLaterTasks, startBarResizeRight, startBarResizeLeft,
  onBarResizeEnd, startTickResize, onTickResizeEnd, startBarMove, onBarMoveEnd, buildVisibleTaskRows,
  renderGantt, scrollToToday, zoomIn, zoomOut, resetZoom, fitToView, collapseAllGantt, computeDateRange,
  DUE_MARKER_TASK_ID, flattenJobs, buildCalendarJobRows, presenceHeartbeat, presenceAvatarColor,
  presenceInitials, presenceAnimDelay, renderPresenceAvatars, isBusyEditing, handleRoomOpen, handleRoomClose,
  queueSharedSync, flushPendingRoomPush, flushPendingSync, hasPendingWriteForProject, pushRoomState,
  ensureCardChecklists, normalizeChecklistAssignees, isChecklistStageVisibleToMe,
  getOpenChecklistItemsForCard, openManageColumnChecklist, closeManageColumnChecklist,
  addColumnChecklistDefaultItem, removeColumnChecklistDefaultItem, getChecklistForStageInProject,
  buildMyChecklistRows, renderMyChecklist, toggleMyChecklistItemDone, toggleMyChecklistSubItemDone,
  addMyChecklistSubItem, deleteMyChecklistSubItem, addMyChecklistItem, deleteMyChecklistItem,
  setMyChecklistItemAssignee, setMyChecklistStageAssignee, getActiveTab, switchTabMorphed, switchTab,
  toggleJobRail, setMobileView, buildHomeOverdueRows, buildHomeStalledRows, buildHomeStageSummary,
  toggleJobChat, buildJobChatFeed, addChatReply, saveBoardColumns, createProject, deleteCardFromShared,
  saveCalendarEvents, deleteCalendarEventFromShared, logActivity, isFinishedColumn,
  checkForNewerVersion,
});
