// Lab story for unmount counting when one subtree leaves among live siblings.
// Renders `count` sibling panels. "Remove panel N" deletes that one panel; the
// panels after it stay mounted. Each panel is PANEL_COMPONENTS components and
// PANEL_ELEMENTS host elements, so one removal must report exactly that many.

import React from 'react';

export const PANEL_COMPONENTS = 5; // Panel, PanelHeader, PanelBody, PanelRow × 2
export const PANEL_ELEMENTS = 6; // section, h3, ul, li × 2, plus the remove button

function PanelHeader({ id }) {
  return <h3>Panel {id}</h3>;
}

function PanelRow({ id, row }) {
  return <li>Row {id}.{row}</li>;
}

function PanelBody({ id }) {
  return (
    <ul>
      <PanelRow id={id} row={1} />
      <PanelRow id={id} row={2} />
    </ul>
  );
}

function Panel({ id, onRemove }) {
  return (
    <section data-testid={`sibling-removal-panel-${id}`}>
      <PanelHeader id={id} />
      <PanelBody id={id} />
      <button type="button" data-testid={`sibling-removal-remove-${id}`} onClick={() => onRemove(id)}>
        Remove panel {id}
      </button>
    </section>
  );
}

export default function SiblingRemovalLab({ count = 5 }) {
  const [ids, setIds] = React.useState(() => Array.from({ length: count }, (_, i) => i + 1));
  const remove = React.useCallback((id) => setIds((current) => current.filter((x) => x !== id)), []);

  return (
    <div data-testid="sibling-removal-lab">
      <p>
        {ids.length} panels; removing one should unmount {PANEL_COMPONENTS} components and{' '}
        {PANEL_ELEMENTS} elements.
      </p>
      <button type="button" data-testid="sibling-removal-reset" onClick={() => setIds(Array.from({ length: count }, (_, i) => i + 1))}>
        Reset
      </button>
      {ids.map((id) => <Panel key={id} id={id} onRemove={remove} />)}
    </div>
  );
}
