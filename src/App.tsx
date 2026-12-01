import '@xyflow/react/dist/style.css';
import { MedolStudio } from './app/EventModelingStudio';

export default function App() {
  return <MedolStudio />;
}

export function PreviewApp() {
  return <MedolStudio previewOnly />;
}

export function EditorApp() {
  return <MedolStudio editorOnly />;
}
