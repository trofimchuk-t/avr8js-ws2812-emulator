import type { LedConfig, SerialConfig, SketchFile } from "@avr8js-ws2812/engine";
import { useCallback, useEffect, useRef, useState } from "react";
import { getProject, updateProject, type ProjectSummary } from "../lib/api";
import { errorText } from "../lib/errors";

const SAVE_DELAY_MS = 800;

export interface Draft {
  name: string;
  led: LedConfig;
  serial: SerialConfig;
  files: SketchFile[];
  main: string;
}

export type SaveState = "saved" | "dirty" | "saving" | "error";

/** What is sent to the server; also what "unsaved" is measured against. */
function payloadOf(draft: Draft) {
  return {
    name: draft.name.trim() || "Untitled",
    led: draft.led,
    serial: draft.serial,
    files: draft.files,
    main: draft.main,
  };
}

interface Session {
  /** The project this state belongs to. */
  id: string | null;
  draft: Draft | null;
  loadError: string;
  saveState: SaveState;
  saveError: string;
}

const freshSession = (id: string | null): Session => ({
  id,
  draft: null,
  loadError: "",
  saveState: "saved",
  saveError: "",
});

/**
 * Loads a project and keeps a local draft of it, saved 800 ms after the last edit. Saves are
 * serialised; pending changes are written when the project is left (including a switch to
 * another `id`), and closing the tab warns.
 */
export function useProjectDraft(id: string | null, onSaved: (project: ProjectSummary) => void) {
  const [session, setSession] = useState(() => freshSession(id));
  // A new project starts from scratch. Resetting during render means nothing ever sees the
  // previous project's draft together with the new id.
  let current = session;
  if (session.id !== id) {
    current = freshSession(id);
    setSession(current);
  }

  /** The latest rendered state (read by saves that run later). */
  const latest = useRef(current);
  latest.current = current;
  /** The state of the last commit: in an effect cleanup it is still the project being left. */
  const committed = useRef(current);
  useEffect(() => {
    committed.current = session;
  });
  /** What the server has, per project id. */
  const savedJson = useRef(new Map<string, string>());
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  /** Updates the state of project `forId`, unless another project is open by now. */
  const patch = useCallback((forId: string, change: Partial<Session>) => {
    setSession((s) => (s.id === forId ? { ...s, ...change } : s));
  }, []);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    getProject(id).then(
      (project) => {
        if (cancelled) return;
        const loaded = {
          name: project.name,
          led: project.led,
          serial: project.serial,
          files: project.files,
          main: project.mainFile,
        };
        savedJson.current.set(id, JSON.stringify(payloadOf(loaded)));
        patch(id, { draft: loaded });
      },
      (err) => !cancelled && patch(id, { loadError: errorText(err) }),
    );
    return () => {
      cancelled = true;
    };
  }, [id, patch]);

  /**
   * Saves after any save already in flight: `snapshot` if given, otherwise the latest draft
   * at the time the save runs.
   */
  const saveDraft = useCallback(
    (snapshot?: { id: string; draft: Draft }) => {
      saveChain.current = saveChain.current.then(async () => {
        const target = snapshot ?? latest.current;
        if (!target.id || !target.draft) return;
        const projectId = target.id;
        const payload = payloadOf(target.draft);
        const json = JSON.stringify(payload);
        if (json === savedJson.current.get(projectId)) return;
        patch(projectId, { saveState: "saving" });
        try {
          const project = await updateProject(projectId, payload);
          savedJson.current.set(projectId, json);
          onSavedRef.current(project);
          const now = latest.current;
          const dirty = now.draft && JSON.stringify(payloadOf(now.draft)) !== json;
          patch(projectId, { saveError: "", saveState: dirty ? "dirty" : "saved" });
        } catch (err) {
          patch(projectId, { saveError: errorText(err), saveState: "error" });
        }
      });
      return saveChain.current;
    },
    [patch],
  );
  const save = useCallback(() => saveDraft(), [saveDraft]);

  const { draft } = current;
  useEffect(() => {
    if (!id || !draft || JSON.stringify(payloadOf(draft)) === savedJson.current.get(id)) return;
    patch(id, { saveState: "dirty" });
    const timer = setTimeout(() => void saveDraft(), SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [id, draft, patch, saveDraft]);

  // Switching projects or leaving: write out what is pending for the project being left.
  useEffect(
    () => () => {
      const left = committed.current;
      if (left.id === id && left.id && left.draft)
        void saveDraft({ id: left.id, draft: left.draft });
    },
    [id, saveDraft],
  );

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      const { id, draft } = latest.current;
      if (id && draft && JSON.stringify(payloadOf(draft)) !== savedJson.current.get(id)) {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  const update = useCallback(
    (change: Partial<Draft>) =>
      setSession((s) => (s.id === id && s.draft ? { ...s, draft: { ...s.draft, ...change } } : s)),
    [id],
  );
  const editFile = useCallback(
    (name: string, content: string) =>
      setSession((s) =>
        s.id === id && s.draft
          ? {
              ...s,
              draft: {
                ...s.draft,
                files: s.draft.files.map((f) => (f.name === name ? { ...f, content } : f)),
              },
            }
          : s,
      ),
    [id],
  );

  return {
    draft: current.draft,
    loadError: current.loadError,
    saveState: current.saveState,
    saveError: current.saveError,
    save,
    update,
    editFile,
  };
}
