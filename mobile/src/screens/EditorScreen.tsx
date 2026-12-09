import React, { useEffect, useMemo, useState } from "react";
import { Alert, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as FileSystem from "expo-file-system";
import * as Sharing from "expo-sharing";
import { mobileRequest } from "@/services/api";
import { clampNorm, type MobileElement } from "@/services/coordinates";
import { MobilePdfCanvas } from "@/components/MobilePdfCanvas";
import { Colors, TouchTarget } from "@/theme/tokens";

export function EditorScreen({ route, navigation }: { route: any; navigation: any }) {
  const { documentId } = route.params;
  const { width } = useWindowDimensions();

  const [doc, setDoc] = useState<any | null>(null);
  const [elements, setElements] = useState<MobileElement[]>([]);
  const [optVersion, setOptVersion] = useState(1);
  const [currentPage, setCurrentPage] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saveLabel, setSaveLabel] = useState("Saved");

  const [sheetOpen, setSheetOpen] = useState(false);
  const [signatures, setSignatures] = useState<any[]>([]);
  const [stamps, setStamps] = useState<any[]>([]);

  useEffect(() => {
    let active = true;
    async function load() {
      const [d, sigs, stps] = await Promise.all([
        mobileRequest<any>(`/documents/${documentId}`),
        mobileRequest<{ items: any[] }>("/signatures"),
        mobileRequest<{ items: any[] }>("/stamps"),
      ]);
      if (!active) return;
      setDoc(d);
      setElements(d.elements || []);
      setOptVersion(d.optimistic_version || 1);
      setSignatures(sigs.items || []);
      setStamps(stps.items || []);
    }
    load().catch((err) => Alert.alert("Error", err?.message || "Failed to open editor"));
    return () => {
      active = false;
    };
  }, [documentId]);

  const assetUrlMap = useMemo(() => {
    const map: Record<string, string> = {};
    signatures.forEach((s) => (map[s.id] = s.processed_url));
    stamps.forEach((s) => (map[s.id] = s.processed_url));
    return map;
  }, [signatures, stamps]);

  const saveElements = async (nextElements: MobileElement[]) => {
    setSaveLabel("Saving...");
    try {
      const res = await mobileRequest<{ optimistic_version: number }>(`/documents/${documentId}/elements`, {
        method: "PUT",
        body: JSON.stringify({ expected_optimistic_version: optVersion, elements: nextElements }),
      });
      setOptVersion(res.optimistic_version);
      setSaveLabel("Saved");
    } catch (err: any) {
      setSaveLabel("Retry Needed");
      Alert.alert("Save Failed", err?.message || "Could not save edits");
    }
  };

  const updateElement = (id: string, patch: Partial<MobileElement>) => {
    setSaveLabel("Unsaved");
    setElements((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  };

  const addAsset = (asset: any, kind: "signature" | "stamp") => {
    if (!doc) return;
    const pageMeta = doc.pages[currentPage] || doc.pages[0];
    const ratio = asset.height_px / Math.max(1, asset.width_px);
    const wNorm = kind === "stamp" ? 0.22 : 0.30;
    const hNorm = clampNorm((wNorm * pageMeta.width_pt * ratio) / Math.max(1, pageMeta.height_pt), 0.05, 0.45);
    const newEl: MobileElement = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      document_id: doc.id,
      page_index: currentPage,
      asset_id: asset.id,
      asset_kind: kind,
      element_type: kind,
      x_norm: 0.32,
      y_norm: 0.65,
      width_norm: wNorm,
      height_norm: hNorm,
      rotation_deg: 0,
      opacity: 1,
      layer_order: elements.length + 1,
      locked: false,
      maintain_aspect_ratio: true,
    };
    const next = [...elements, newEl];
    setElements(next);
    setSelectedId(newEl.id);
    setSheetOpen(false);
    saveElements(next);
  };

  const exportAndShare = async () => {
    if (!doc) return;
    try {
      await saveElements(elements);
      const res = await mobileRequest<{ download_url: string }>(`/documents/${doc.id}/export`, {
        method: "POST",
        body: JSON.stringify({ flattened: false, export_format: "pdf", acknowledge_digital_signature_warning: true }),
      });
      const localUri = `${FileSystem.documentDirectory}${doc.title}_signed.pdf`;
      const dl = await FileSystem.downloadAsync(res.download_url, localUri);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(dl.uri);
      } else {
        Alert.alert("Exported", "Signed PDF saved cleanly.");
      }
    } catch (err: any) {
      Alert.alert("Export Failed", err?.message || "Could not export PDF");
    }
  };

  if (!doc) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
          <Text>Loading document canvas...</Text>
        </View>
      </SafeAreaView>
    );
  }

  const pageMeta = doc.pages[currentPage] || doc.pages[0];
  const selectedEl = elements.find((e) => e.id === selectedId) || null;

  return (
    <SafeAreaView style={styles.safe}>
      {/* Top Bar */}
      <View style={styles.topBar}>
        <TouchableOpacity style={styles.iconBtn} onPress={() => navigation.goBack()}>
          <Text style={styles.link}>← Back</Text>
        </TouchableOpacity>
        <Text style={styles.docTitle} numberOfLines={1}>{doc.title}</Text>
        <Text style={styles.saveBadge}>{saveLabel}</Text>
        <TouchableOpacity style={styles.saveBtn} onPress={() => saveElements(elements)}>
          <Text style={styles.saveBtnTxt}>Save</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.exportBtn} onPress={exportAndShare}>
          <Text style={styles.exportBtnTxt}>Export</Text>
        </TouchableOpacity>
      </View>

      {/* Page Switcher */}
      <View style={styles.pageStrip}>
        <TouchableOpacity
          style={styles.pageBtn}
          disabled={currentPage === 0}
          onPress={() => setCurrentPage((p) => Math.max(0, p - 1))}
        >
          <Text>Prev Page</Text>
        </TouchableOpacity>
        <Text style={styles.pageIndicator}>Page {currentPage + 1} / {doc.page_count}</Text>
        <TouchableOpacity
          style={styles.pageBtn}
          disabled={currentPage >= doc.page_count - 1}
          onPress={() => setCurrentPage((p) => Math.min(doc.page_count - 1, p + 1))}
        >
          <Text>Next Page</Text>
        </TouchableOpacity>
      </View>

      {/* Interactive Document Canvas */}
      <ScrollView contentContainerStyle={styles.canvasContainer}>
        <MobilePdfCanvas
          pageImageUrl={pageMeta.thumbnail_url}
          pageWidthPt={pageMeta.width_pt}
          pageHeightPt={pageMeta.height_pt}
          viewportWidth={width}
          elements={elements.filter((e) => e.page_index === currentPage)}
          assetUrlMap={assetUrlMap}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onChangeElement={updateElement}
        />
      </ScrollView>

      {/* Contextual Element Toolbar */}
      {selectedEl && (
        <View style={styles.contextBar}>
          <TouchableOpacity
            style={styles.ctxBtn}
            onPress={() => updateElement(selectedEl.id, { rotation_deg: (selectedEl.rotation_deg + 15) % 360 })}
          >
            <Text style={styles.ctxTxt}>Rotate +15°</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.ctxBtn}
            onPress={() => updateElement(selectedEl.id, { opacity: selectedEl.opacity > 0.5 ? 0.5 : 1.0 })}
          >
            <Text style={styles.ctxTxt}>Opacity {Math.round(selectedEl.opacity * 100)}%</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.ctxBtn}
            onPress={() => updateElement(selectedEl.id, { locked: !selectedEl.locked })}
          >
            <Text style={styles.ctxTxt}>{selectedEl.locked ? "Unlock" : "Lock"}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.ctxBtn, { borderColor: Colors.error }]}
            onPress={() => {
              if (selectedEl.locked) return;
              const next = elements.filter((e) => e.id !== selectedEl.id);
              setElements(next);
              setSelectedId(null);
              saveElements(next);
            }}
          >
            <Text style={[styles.ctxTxt, { color: Colors.error }]}>Delete</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Bottom Action Bar */}
      <View style={styles.bottomBar}>
        <TouchableOpacity style={styles.sheetTrigger} onPress={() => setSheetOpen(true)}>
          <Text style={styles.sheetTriggerTxt}>+ Place Signature or Stamp</Text>
        </TouchableOpacity>
      </View>

      {/* Bottom Sheet Asset Picker */}
      <Modal visible={sheetOpen} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Choose Verified Signature or Stamp</Text>
              <TouchableOpacity onPress={() => setSheetOpen(false)}>
                <Text style={styles.link}>Close</Text>
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={{ gap: 10, paddingBottom: 24 }}>
              <Text style={styles.groupHdr}>Signatures</Text>
              {signatures.map((s) => (
                <TouchableOpacity key={s.id} style={styles.pickRow} onPress={() => addAsset(s, "signature")}>
                  <Text style={styles.pickName}>{s.name}</Text>
                  <Text style={styles.link}>Place</Text>
                </TouchableOpacity>
              ))}
              <Text style={styles.groupHdr}>Stamps & Seals</Text>
              {stamps.map((s) => (
                <TouchableOpacity key={s.id} style={styles.pickRow} onPress={() => addAsset(s, "stamp")}>
                  <Text style={styles.pickName}>{s.name}</Text>
                  <Text style={styles.link}>Place</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#E2E8F0" },
  topBar: { minHeight: 54, backgroundColor: Colors.surface, flexDirection: "row", alignItems: "center", paddingHorizontal: 10, gap: 8, borderBottomWidth: 1, borderColor: Colors.border },
  iconBtn: { minHeight: TouchTarget.minHeight, justifyContent: "center", paddingHorizontal: 6 },
  link: { color: Colors.primary, fontWeight: "700", fontSize: 13 },
  docTitle: { flex: 1, fontWeight: "700", fontSize: 14, color: Colors.textPrimary },
  saveBadge: { fontSize: 11, color: Colors.textMuted },
  saveBtn: { minHeight: 38, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: Colors.border, justifyContent: "center" },
  saveBtnTxt: { fontSize: 12, fontWeight: "600" },
  exportBtn: { minHeight: 38, paddingHorizontal: 12, borderRadius: 8, backgroundColor: Colors.primary, justifyContent: "center" },
  exportBtnTxt: { color: "#FFF", fontSize: 12, fontWeight: "700" },
  pageStrip: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: Colors.surface, paddingHorizontal: 12, paddingVertical: 6, borderBottomWidth: 1, borderColor: Colors.border },
  pageBtn: { minHeight: 36, paddingHorizontal: 10, justifyContent: "center" },
  pageIndicator: { fontSize: 12, fontWeight: "600" },
  canvasContainer: { padding: 12, alignItems: "center" },
  contextBar: { flexDirection: "row", flexWrap: "wrap", gap: 6, padding: 8, backgroundColor: Colors.surface, borderTopWidth: 1, borderColor: Colors.border },
  ctxBtn: { minHeight: 40, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: Colors.border, justifyContent: "center" },
  ctxTxt: { fontSize: 12, fontWeight: "600", color: Colors.textPrimary },
  bottomBar: { padding: 10, backgroundColor: Colors.surface, borderTopWidth: 1, borderColor: Colors.border },
  sheetTrigger: { minHeight: TouchTarget.minHeight, backgroundColor: Colors.primary, borderRadius: 12, justifyContent: "center", alignItems: "center" },
  sheetTriggerTxt: { color: "#FFF", fontWeight: "700", fontSize: 15 },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  sheet: { backgroundColor: Colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, maxHeight: "70%" },
  sheetHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 },
  sheetTitle: { fontSize: 16, fontWeight: "700", color: Colors.textPrimary },
  groupHdr: { fontSize: 12, fontWeight: "700", color: Colors.textMuted, marginTop: 8 },
  pickRow: { minHeight: TouchTarget.minHeight, flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderBottomWidth: 1, borderColor: Colors.border },
  pickName: { fontSize: 14, fontWeight: "600", color: Colors.textPrimary },
});
