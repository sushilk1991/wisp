// Runs the React example on the embedding page: the same component the page shows.
import { createRoot } from "react-dom/client";
import { LampSwitch } from "./WispAnimation.jsx";

export function mountReact(el) {
  createRoot(el).render(<LampSwitch />);
}
