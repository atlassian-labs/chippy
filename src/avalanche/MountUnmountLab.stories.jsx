import MountUnmountLab from './MountUnmountLab.jsx';
import SiblingRemovalLab from './SiblingRemovalLab.jsx';

export default {
  title: 'Avalanche/MountUnmountLab',
  component: MountUnmountLab,
};

export const Default = {
  args: { count: 6 },
};

export const ManualSwap = {
  args: { count: 6, autoSwap: false },
};

// One panel unmounts while its siblings stay mounted. Avalanche must count
// only the removed panel, not the live panels that follow it.
export const RemoveOneAmongSiblings = {
  render: () => <SiblingRemovalLab count={5} />,
};
