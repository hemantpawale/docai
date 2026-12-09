import { create } from "zustand";
import type { EditorElement } from "@/lib/coordinates";

export type SaveStatus = "saved" | "saving" | "dirty" | "conflict" | "error";

interface EditorStore {
  documentId: string | null;
  optimisticVersion: number;
  elements: EditorElement[];
  selectedIds: string[];
  clipboard: EditorElement[];
  past: EditorElement[][];
  future: EditorElement[][];
  zoom: number;
  fitMode: "custom" | "width" | "page";
  currentPage: number;
  snapEnabled: boolean;
  saveStatus: SaveStatus;
  lastSavedAt: string | null;
  activeTool: "select" | "text" | "date" | "initials" | "checkbox" | "highlight" | "freehand";

  initDocument: (docId: string, version: number, elements: EditorElement[]) => void;
  setElements: (elements: EditorElement[], recordHistory?: boolean) => void;
  addElement: (el: EditorElement) => void;
  updateElement: (id: string, patch: Partial<EditorElement>, recordHistory?: boolean) => void;
  applyElementToAllPages: (id: string, pageCount: number) => void;
  removeSyncedCopies: (id: string, includeAll: boolean) => void;
  commitHistorySnapshot: (prev: EditorElement[]) => void;
  deleteSelected: () => void;
  duplicateSelected: () => void;
  copySelected: () => void;
  pasteClipboard: (targetPageIndex: number) => void;
  bringForward: (id: string) => void;
  sendBackward: (id: string) => void;
  toggleLock: (id: string) => void;
  selectElement: (id: string, multi?: boolean) => void;
  clearSelection: () => void;
  undo: () => void;
  redo: () => void;
  setZoom: (zoom: number, fitMode?: "custom" | "width" | "page") => void;
  setCurrentPage: (pageIndex: number) => void;
  setSnapEnabled: (snap: boolean) => void;
  setActiveTool: (tool: EditorStore["activeTool"]) => void;
  setSaveState: (status: SaveStatus, version?: number, savedAt?: string) => void;
}

const MAX_HISTORY = 60;

export const useEditorStore = create<EditorStore>((set, get) => ({
  documentId: null,
  optimisticVersion: 1,
  elements: [],
  selectedIds: [],
  clipboard: [],
  past: [],
  future: [],
  zoom: 1.0,
  fitMode: "width",
  currentPage: 0,
  snapEnabled: true,
  saveStatus: "saved",
  lastSavedAt: null,
  activeTool: "select",

  initDocument: (docId, version, elements) =>
    set({
      documentId: docId,
      optimisticVersion: version,
      elements,
      selectedIds: [],
      past: [],
      future: [],
      currentPage: 0,
      saveStatus: "saved",
    }),

  setElements: (elements, recordHistory = true) =>
    set((s) => ({
      past: recordHistory ? [...s.past.slice(-(MAX_HISTORY - 1)), s.elements] : s.past,
      future: recordHistory ? [] : s.future,
      elements,
      saveStatus: "dirty",
    })),

  commitHistorySnapshot: (prev) =>
    set((s) => ({
      past: [...s.past.slice(-(MAX_HISTORY - 1)), prev],
      future: [],
    })),

  addElement: (el) =>
    set((s) => ({
      past: [...s.past.slice(-(MAX_HISTORY - 1)), s.elements],
      future: [],
      elements: [...s.elements, el],
      selectedIds: [el.id],
      saveStatus: "dirty",
      activeTool: "select",
    })),

  updateElement: (id, patch, recordHistory = false) =>
    set((s) => {
      const target = s.elements.find((e) => e.id === id);
      const syncGroupId = typeof target?.payload?.sync_group_id === "string" ? target.payload.sync_group_id : null;
      const syncPatch: Partial<EditorElement> = {};
      if (syncGroupId) {
        if (patch.x_norm !== undefined) syncPatch.x_norm = patch.x_norm;
        if (patch.y_norm !== undefined) syncPatch.y_norm = patch.y_norm;
        if (patch.width_norm !== undefined) syncPatch.width_norm = patch.width_norm;
        if (patch.height_norm !== undefined) syncPatch.height_norm = patch.height_norm;
        if (patch.rotation_deg !== undefined) syncPatch.rotation_deg = patch.rotation_deg;
        if (patch.opacity !== undefined) syncPatch.opacity = patch.opacity;
        if (patch.maintain_aspect_ratio !== undefined) syncPatch.maintain_aspect_ratio = patch.maintain_aspect_ratio;
      }
      const hasSyncPatch = syncGroupId !== null && Object.keys(syncPatch).length > 0;
      return {
        past: recordHistory ? [...s.past.slice(-(MAX_HISTORY - 1)), s.elements] : s.past,
        future: recordHistory ? [] : s.future,
        elements: s.elements.map((e) => {
          if (e.id === id) return { ...e, ...patch };
          if (hasSyncPatch && !e.locked && e.payload?.sync_group_id === syncGroupId) {
            return { ...e, ...syncPatch };
          }
          return e;
        }),
        saveStatus: "dirty",
      };
    }),

  applyElementToAllPages: (id, pageCount) =>
    set((s) => {
      const source = s.elements.find((e) => e.id === id);
      if (!source || pageCount <= 1) return s;
      const groupId =
        typeof source.payload?.sync_group_id === "string" && source.payload.sync_group_id
          ? source.payload.sync_group_id
          : crypto.randomUUID();
      const syncedPayload = { ...(source.payload || {}), sync_group_id: groupId };

      const next: EditorElement[] = s.elements.map((e) => {
        if (e.id === id) {
          return { ...e, payload: syncedPayload };
        }
        if (!e.locked && e.payload?.sync_group_id === groupId) {
          return {
            ...e,
            x_norm: source.x_norm,
            y_norm: source.y_norm,
            width_norm: source.width_norm,
            height_norm: source.height_norm,
            rotation_deg: source.rotation_deg,
            opacity: source.opacity,
            maintain_aspect_ratio: source.maintain_aspect_ratio,
            payload: syncedPayload,
          };
        }
        return e;
      });

      const coveredPages = new Set(
        next.filter((e) => e.payload?.sync_group_id === groupId).map((e) => e.page_index)
      );
      for (let pageIdx = 0; pageIdx < pageCount; pageIdx++) {
        if (coveredPages.has(pageIdx)) continue;
        next.push({
          ...source,
          id: crypto.randomUUID(),
          page_index: pageIdx,
          locked: false,
          payload: syncedPayload,
        });
      }

      return {
        past: [...s.past.slice(-(MAX_HISTORY - 1)), s.elements],
        future: [],
        elements: next,
        saveStatus: "dirty",
      };
    }),

  removeSyncedCopies: (id, includeAll) =>
    set((s) => {
      const target = s.elements.find((e) => e.id === id);
      const groupId = typeof target?.payload?.sync_group_id === "string" ? target.payload.sync_group_id : null;
      if (!target || !groupId) return s;

      if (includeAll) {
        const next = s.elements.filter((e) => e.locked || e.payload?.sync_group_id !== groupId);
        return {
          past: [...s.past.slice(-(MAX_HISTORY - 1)), s.elements],
          future: [],
          elements: next,
          selectedIds: s.selectedIds.filter((selId) => next.some((e) => e.id === selId)),
          saveStatus: "dirty",
        };
      }

      const { sync_group_id: _removed, ...restPayload } = target.payload || {};
      return {
        past: [...s.past.slice(-(MAX_HISTORY - 1)), s.elements],
        future: [],
        elements: s.elements.map((e) => (e.id === id ? { ...e, payload: restPayload } : e)),
        saveStatus: "dirty",
      };
    }),

  deleteSelected: () =>
    set((s) => {
      if (s.selectedIds.length === 0) return s;
      const lockedSet = new Set(s.elements.filter((e) => e.locked).map((e) => e.id));
      const next = s.elements.filter((e) => !s.selectedIds.includes(e.id) || lockedSet.has(e.id));
      return {
        past: [...s.past.slice(-(MAX_HISTORY - 1)), s.elements],
        future: [],
        elements: next,
        selectedIds: s.selectedIds.filter((id) => lockedSet.has(id)),
        saveStatus: "dirty",
      };
    }),

  duplicateSelected: () => {
    const s = get();
    if (s.selectedIds.length === 0) return;
    const maxOrder = s.elements.reduce((m, e) => Math.max(m, e.layer_order), 0);
    const clones: EditorElement[] = [];
    s.elements
      .filter((e) => s.selectedIds.includes(e.id))
      .forEach((orig, idx) => {
        clones.push({
          ...orig,
          id: crypto.randomUUID(),
          x_norm: Math.min(1 - orig.width_norm, orig.x_norm + 0.03),
          y_norm: Math.min(1 - orig.height_norm, orig.y_norm + 0.03),
          layer_order: maxOrder + idx + 1,
          locked: false,
        });
      });
    set({
      past: [...s.past.slice(-(MAX_HISTORY - 1)), s.elements],
      future: [],
      elements: [...s.elements, ...clones],
      selectedIds: clones.map((c) => c.id),
      saveStatus: "dirty",
    });
  },

  copySelected: () => {
    const s = get();
    const copied = s.elements.filter((e) => s.selectedIds.includes(e.id));
    set({ clipboard: copied });
  },

  pasteClipboard: (targetPageIndex) => {
    const s = get();
    if (s.clipboard.length === 0) return;
    const maxOrder = s.elements.reduce((m, e) => Math.max(m, e.layer_order), 0);
    const pasted = s.clipboard.map((orig, idx) => ({
      ...orig,
      id: crypto.randomUUID(),
      page_index: targetPageIndex,
      x_norm: Math.min(1 - orig.width_norm, orig.x_norm + 0.025),
      y_norm: Math.min(1 - orig.height_norm, orig.y_norm + 0.025),
      layer_order: maxOrder + idx + 1,
      locked: false,
    }));
    set({
      past: [...s.past.slice(-(MAX_HISTORY - 1)), s.elements],
      future: [],
      elements: [...s.elements, ...pasted],
      selectedIds: pasted.map((p) => p.id),
      saveStatus: "dirty",
    });
  },

  bringForward: (id) =>
    set((s) => {
      const maxOrder = s.elements.reduce((m, e) => Math.max(m, e.layer_order), 0);
      return {
        past: [...s.past.slice(-(MAX_HISTORY - 1)), s.elements],
        future: [],
        elements: s.elements.map((e) => (e.id === id ? { ...e, layer_order: maxOrder + 1 } : e)),
        saveStatus: "dirty",
      };
    }),

  sendBackward: (id) =>
    set((s) => {
      const minOrder = s.elements.reduce((m, e) => Math.min(m, e.layer_order), 1);
      return {
        past: [...s.past.slice(-(MAX_HISTORY - 1)), s.elements],
        future: [],
        elements: s.elements.map((e) => (e.id === id ? { ...e, layer_order: Math.max(0, minOrder - 1) } : e)),
        saveStatus: "dirty",
      };
    }),

  toggleLock: (id) =>
    set((s) => ({
      past: [...s.past.slice(-(MAX_HISTORY - 1)), s.elements],
      future: [],
      elements: s.elements.map((e) => (e.id === id ? { ...e, locked: !e.locked } : e)),
      saveStatus: "dirty",
    })),

  selectElement: (id, multi = false) =>
    set((s) => {
      if (!multi) return { selectedIds: [id] };
      return {
        selectedIds: s.selectedIds.includes(id)
          ? s.selectedIds.filter((x) => x !== id)
          : [...s.selectedIds, id],
      };
    }),

  clearSelection: () => set({ selectedIds: [] }),

  undo: () =>
    set((s) => {
      if (s.past.length === 0) return s;
      const previous = s.past[s.past.length - 1];
      return {
        past: s.past.slice(0, -1),
        future: [s.elements, ...s.future.slice(0, MAX_HISTORY - 1)],
        elements: previous,
        selectedIds: [],
        saveStatus: "dirty",
      };
    }),

  redo: () =>
    set((s) => {
      if (s.future.length === 0) return s;
      const next = s.future[0];
      return {
        past: [...s.past.slice(-(MAX_HISTORY - 1)), s.elements],
        future: s.future.slice(1),
        elements: next,
        selectedIds: [],
        saveStatus: "dirty",
      };
    }),

  setZoom: (zoom, fitMode = "custom") =>
    set({ zoom: Math.max(0.35, Math.min(3.0, zoom)), fitMode }),

  setCurrentPage: (currentPage) => set({ currentPage }),
  setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
  setActiveTool: (activeTool) => set({ activeTool }),
  setSaveState: (saveStatus, version, savedAt) =>
    set((s) => ({
      saveStatus,
      optimisticVersion: version ?? s.optimisticVersion,
      lastSavedAt: savedAt ?? s.lastSavedAt,
    })),
}));
