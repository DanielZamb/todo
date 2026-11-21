import { Shell } from "./shell/shell.tsx";

export default function App() {
  return <Shell setCompact={(compact) => window.todo.setCompact(compact)} />;
}
