import { DocumentEditorWorkspace } from "@/components/editor/DocumentEditorWorkspace";

export default async function EditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DocumentEditorWorkspace documentId={id} />;
}
