/** Session history stores immutable draft snapshots. The feature transaction owns committed history. */
export function createCageDraftHistory(limit = 40) {
  const undo = [], redo = [];
  function move(source, target, current) {
    if (!source.length) return null;
    target.push(current);
    return source.pop();
  }
  return {
    remember(before) {
      undo.push(before);
      if (undo.length > limit) undo.shift();
      redo.length = 0;
    },
    undo: current => move(undo, redo, current),
    redo: current => move(redo, undo, current),
    state: () => ({ canUndo: undo.length > 0, canRedo: redo.length > 0 }),
  };
}