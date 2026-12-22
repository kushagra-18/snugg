import { createRoot } from "react-dom/client";

import { Nib } from "./Nib";
import { Hazel, Meadow } from "./scenery";

/** The drawings around a written page. The words don't need any of this. */
const draw = (id: string, drawing: React.ReactNode) => {
  const place = document.getElementById(id);
  if (place) createRoot(place).render(drawing);
};
draw("view", <Meadow />);
draw("branch", <Hazel />);
draw("nib", <Nib size={170} />);
