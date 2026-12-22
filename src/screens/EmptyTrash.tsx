import { emptyTrash } from "../lib/store";
import { Confirm } from "../ui/controls";

export const EmptyTrash = ({ onClose }: { onClose: () => void }) => (
  <Confirm
    title="Empty the Trash?"
    description="These items will be gone from every device, and there's no way to get them back."
    action="Empty Trash"
    onConfirm={() => void emptyTrash()}
    onClose={onClose}
  />
);
